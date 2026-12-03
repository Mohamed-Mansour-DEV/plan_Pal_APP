import { APIConnectionTimeoutError, APIError } from "openai";
import { describe, expect, it } from "vitest";
import { buildResponsesParams, createOpenAIProvider, type ProviderRequest, type ResponsesClient } from "../../../apps/api/src/modules/classification/provider.js";
import { MODEL_OUTPUT_SCHEMA, parseModelOutput } from "../../../apps/api/src/modules/classification/schema.js";
import { locateQuote } from "../../../apps/api/src/modules/classification/quotes.js";
import { task } from "./fixtures.js";

const req: ProviderRequest = { model: "m", instructions: "i", input: "x", maxOutputTokens: 100, timeoutMs: 1000 };

function fakeClient(impl: () => Promise<unknown>): ResponsesClient & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    responses: { create: (...args: unknown[]) => { calls.push(args); return impl(); } },
  } as unknown as ResponsesClient & { calls: unknown[][] };
}

describe("OpenAI provider wrapper", () => {
  it("sends strict json_schema, no tools, store:false, no SDK retries", async () => {
    const c = fakeClient(async () => ({ id: "r1", status: "completed", output: [], output_text: "{}" }));
    await createOpenAIProvider(c).call(req);
    const [params, opts] = c.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(params).toEqual(buildResponsesParams(req));
    expect(Object.keys(params).sort()).toEqual(["input", "instructions", "max_output_tokens", "model", "store", "text"]);
    expect(opts).toMatchObject({ maxRetries: 0, timeout: 1000 });
  });

  it("maps completed output", async () => {
    const c = fakeClient(async () => ({ id: "r1", status: "completed", output: [], output_text: '{"a":1}' }));
    expect(await createOpenAIProvider(c).call(req)).toEqual({ kind: "output", text: '{"a":1}', responseId: "r1" });
  });

  it("maps a refusal content item", async () => {
    const c = fakeClient(async () => ({
      id: "r2", status: "completed", output_text: "",
      output: [{ type: "message", content: [{ type: "refusal", refusal: "I can't help with that." }] }],
    }));
    expect(await createOpenAIProvider(c).call(req)).toMatchObject({ kind: "refusal" });
  });

  it("maps incomplete", async () => {
    const c = fakeClient(async () => ({ id: "r3", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }));
    expect(await createOpenAIProvider(c).call(req)).toEqual({ kind: "incomplete", reason: "max_output_tokens", responseId: "r3" });
  });

  it("maps SDK timeout", async () => {
    const c = fakeClient(async () => { throw new APIConnectionTimeoutError(); });
    expect(await createOpenAIProvider(c).call(req)).toEqual({ kind: "timeout" });
  });

  it("maps our own abort timer to timeout", async () => {
    const c = fakeClient(() => new Promise(() => {})); // never resolves
    const slow = createOpenAIProvider({
      responses: {
        create: (_p: unknown, o: { signal: AbortSignal }) =>
          new Promise((_r, rej) => o.signal.addEventListener("abort", () => rej(new Error("aborted")))),
      },
    } as unknown as ResponsesClient);
    expect(await slow.call({ ...req, timeoutMs: 20 })).toEqual({ kind: "timeout" });
    void c;
  });

  it.each([[429, true], [503, true], [400, false], [401, false]])("maps HTTP %i (retryable=%s)", async (status, retryable) => {
    const c = fakeClient(async () => { throw new APIError(status, undefined, `http ${status}`, new Headers()); });
    expect(await createOpenAIProvider(c).call(req)).toMatchObject({ kind: "error", httpStatus: status, retryable });
  });
});

describe("model output schema", () => {
  it("is strict-mode compatible: every object closes additionalProperties and requires all keys", () => {
    const walk = (node: unknown, path: string) => {
      if (!node || typeof node !== "object") return;
      const n = node as Record<string, unknown>;
      if (n.type === "object") {
        expect(n.additionalProperties, path).toBe(false);
        expect(new Set(n.required as string[]), path).toEqual(new Set(Object.keys(n.properties as object)));
      }
      for (const [k, v] of Object.entries(n)) walk(v, `${path}/${k}`);
    };
    walk(MODEL_OUTPUT_SCHEMA, "#");
  });

  it("rejects extra and missing fields", () => {
    expect(parseModelOutput("{}").ok).toBe(false);
    expect(parseModelOutput('{"importance":1}').ok).toBe(false);
  });
});

describe("locateQuote", () => {
  const t = task({ title: "Call  the\n“bank” — today", notes: "Second field here" });
  it("finds exact quotes with offsets", () => {
    expect(locateQuote(t, "Second field")).toEqual({ ok: true, span: { field: "notes", start: 0, end: 12, text: "Second field" } });
  });
  it("tolerates whitespace and typographic punctuation, returning the original text", () => {
    const r = locateQuote(t, 'Call the "bank" - today');
    expect(r.ok && r.span).toEqual({ field: "title", start: 0, end: t.title.length, text: t.title });
  });
  it("is case-sensitive and rejects too-short quotes", () => {
    expect(locateQuote(t, "call the")).toEqual({ ok: false, reason: "quote_not_found" });
    expect(locateQuote(t, "C")).toEqual({ ok: false, reason: "quote_invalid" });
  });
});
