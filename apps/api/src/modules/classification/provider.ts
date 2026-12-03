/**
 * Provider boundary. The adapter only depends on the `EvidenceProvider`
 * interface, so tests use a fake and production uses the OpenAI Responses API.
 *
 * Everything the provider can do is normalised into a small ProviderOutcome
 * union, so the adapter never sees SDK exceptions or raw response objects.
 */
import { APIConnectionTimeoutError, APIError, APIUserAbortError } from "openai";
import type OpenAI from "openai";
import { RESPONSE_FORMAT } from "./schema.js";

/** Exactly what the adapter sends. Note: there is no `tools` field, by design. */
export interface ProviderRequest {
  model: string;
  instructions: string;
  input: string;
  maxOutputTokens: number;
  timeoutMs: number;
}

export type ProviderOutcome =
  | { kind: "output"; text: string; responseId: string | null }
  | { kind: "refusal"; message: string; responseId: string | null }
  | { kind: "incomplete"; reason: string; responseId: string | null }
  | { kind: "timeout" }
  | { kind: "error"; message: string; retryable: boolean; httpStatus: number | null };

export interface EvidenceProvider {
  call(req: ProviderRequest): Promise<ProviderOutcome>;
}

/** Minimal slice of the OpenAI client we use (keeps the wrapper unit-testable). */
export type ResponsesClient = Pick<OpenAI, "responses">;

/** The exact Responses API params. Exported so tests can assert there are no tools. */
export function buildResponsesParams(req: ProviderRequest) {
  return {
    model: req.model,
    instructions: req.instructions,
    input: req.input,
    text: { format: RESPONSE_FORMAT },
    max_output_tokens: req.maxOutputTokens,
    store: false,
    // Intentionally absent: tools, tool_choice, previous_response_id.
  };
}

export function createOpenAIProvider(client: ResponsesClient): EvidenceProvider {
  return {
    async call(req) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), req.timeoutMs);
      try {
        const res = await client.responses.create(buildResponsesParams(req), {
          signal: controller.signal,
          timeout: req.timeoutMs,
          maxRetries: 0, // retries are the job runner's decision, not the adapter's
        });
        const responseId = res.id ?? null;

        // Refusal can appear as a content item of a message output.
        for (const item of res.output ?? []) {
          if (item.type === "message") {
            for (const c of item.content ?? []) {
              if (c.type === "refusal") return { kind: "refusal", message: c.refusal, responseId };
            }
          }
        }
        if (res.status === "incomplete") {
          return { kind: "incomplete", reason: res.incomplete_details?.reason ?? "unknown", responseId };
        }
        if (res.status !== "completed") {
          return { kind: "error", message: `response status ${res.status}`, retryable: res.status === "failed", httpStatus: null };
        }
        return { kind: "output", text: res.output_text ?? "", responseId };
      } catch (e) {
        if (e instanceof APIConnectionTimeoutError || e instanceof APIUserAbortError || controller.signal.aborted) {
          return { kind: "timeout" };
        }
        if (e instanceof APIError) {
          const s = typeof e.status === "number" ? e.status : null;
          return {
            kind: "error",
            message: e.message,
            retryable: s === null || s === 408 || s === 409 || s === 429 || s >= 500,
            httpStatus: s,
          };
        }
        return { kind: "error", message: (e as Error)?.message ?? "unknown error", retryable: false, httpStatus: null };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
