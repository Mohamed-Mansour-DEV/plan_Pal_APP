/**
 * DC-009 classification/evidence adapter (server-only).
 *
 *   classifyEvidence(snapshot) -> AdapterResult
 *
 * Pure with respect to the domain: it receives an owner-scoped snapshot
 * (loaded by the caller through DC-007/DC-008 services), makes ONE model call
 * with no tools, verifies everything, and returns. It has no database or
 * repository imports and performs no writes; persisting the result is the
 * caller's job. Entitlement/funding is checked upstream by DC-008 before a
 * classification job exists; this adapter must only be invoked from that job path.
 */
import { createHash } from "node:crypto";
import { isValidTimezone } from "./dates.js";
import { buildInput, INSTRUCTIONS } from "./prompt.js";
import type { EvidenceProvider } from "./provider.js";
import { parseModelOutput } from "./schema.js";
import type { AdapterResult, ClassifyInput, FailureResult, FailureStatus, ResultMeta } from "./types.js";
import { verifyModelOutput } from "./verify.js";
import { PROMPT_VERSION, SCHEMA_VERSION } from "./versions.js";

if (typeof (globalThis as { window?: unknown }).window !== "undefined") {
  throw new Error("DC-009 classification adapter is server-only and must not be bundled for the browser.");
}

export interface AdapterConfig {
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  /** Max combined title+notes length accepted. */
  maxTaskChars: number;
}

export const DEFAULT_LIMITS = { timeoutMs: 20_000, maxOutputTokens: 1_500, maxTaskChars: 8_000 } as const;

export interface AdapterDeps {
  provider: EvidenceProvider;
  config: AdapterConfig;
  /** Monotonic-ish clock for latency only. Defaults to performance.now(). */
  clock?: () => number;
}

export function idempotencyKey(input: ClassifyInput, model: string): string {
  return createHash("sha256")
    .update([input.task.id, input.task.version, input.context.version, PROMPT_VERSION, SCHEMA_VERSION, model].join("|"))
    .digest("hex");
}

function validateInput(input: ClassifyInput, cfg: AdapterConfig): string | null {
  const { task, context } = input;
  if (!task?.id || !task.ownerId) return "task_missing_identity";
  if (context.ownerId !== task.ownerId) return "context_owner_mismatch";
  if (!task.title || task.title.trim() === "") return "task_title_blank";
  if (task.title.length + (task.notes?.length ?? 0) + (task.consequence?.length ?? 0) > cfg.maxTaskChars) return "task_text_too_long";
  if (!isValidTimezone(context.timezone)) return "invalid_timezone";
  if (!(input.now instanceof Date) || Number.isNaN(input.now.getTime())) return "invalid_now";
  return null;
}

export async function classifyEvidence(input: ClassifyInput, deps: AdapterDeps): Promise<AdapterResult> {
  const clock = deps.clock ?? (() => performance.now());
  const started = clock();
  const cfg = deps.config;

  const meta = (responseId: string | null = null): ResultMeta => ({
    promptVersion: PROMPT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    taskId: input.task?.id ?? "",
    taskVersion: input.task?.version ?? -1,
    contextVersion: input.context?.version ?? -1,
    contextStatus: input.context?.status ?? "skipped",
    model: cfg.model,
    providerResponseId: responseId,
    idempotencyKey: input.task && input.context ? idempotencyKey(input, cfg.model) : "",
    latencyMs: Math.round(clock() - started),
  });

  const fail = (status: FailureStatus, code: string, message: string, retryable: boolean, responseId: string | null = null): FailureResult => ({
    status,
    // contractCode = DC-002 ErrorEnvelope.error.code for the API/job boundary.
    error: { code, contractCode: status === "invalid_input" ? "VALIDATION_ERROR" : "PROVIDER_UNAVAILABLE", message, retryable },
    meta: meta(responseId),
  });

  const invalid = validateInput(input, cfg);
  if (invalid) return fail("invalid_input", invalid, `Input rejected: ${invalid}`, false);

  let outcome;
  try {
    outcome = await deps.provider.call({
      model: cfg.model,
      instructions: INSTRUCTIONS,
      input: buildInput(input),
      maxOutputTokens: cfg.maxOutputTokens,
      timeoutMs: cfg.timeoutMs,
    });
  } catch (e) {
    return fail("provider_error", "provider_exception", (e as Error)?.message ?? "provider threw", true);
  }

  switch (outcome.kind) {
    case "timeout":
      return fail("timeout", "provider_timeout", `No response within ${cfg.timeoutMs} ms`, true);
    case "refusal":
      return fail("refused", "model_refused", "The model declined to classify this task.", false, outcome.responseId);
    case "incomplete":
      return fail("incomplete", `incomplete_${outcome.reason}`, `Model output incomplete (${outcome.reason}).`, false, outcome.responseId);
    case "error":
      return fail(
        "provider_error",
        outcome.httpStatus ? `provider_http_${outcome.httpStatus}` : "provider_error",
        outcome.message,
        outcome.retryable,
      );
    case "output": {
      const parsed = parseModelOutput(outcome.text);
      if (!parsed.ok) return fail("malformed_output", "schema_validation_failed", parsed.error, true, outcome.responseId);
      const v = verifyModelOutput(parsed.value, input);
      return {
        status: v.questions.length > 0 ? "needs_clarification" : "ok",
        evidence: v.evidence,
        trace: v.trace,
        questions: v.questions,
        rejected: v.rejected,
        meta: meta(outcome.responseId),
      };
    }
  }
}
