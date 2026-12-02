import type { EvidenceProvider, ProviderOutcome, ProviderRequest } from "../../../apps/api/src/modules/classification/provider.js";
import type { ModelOutput } from "../../../apps/api/src/modules/classification/schema.js";
import type { AdapterConfig } from "../../../apps/api/src/modules/classification/adapter.js";

/** Records every request; returns a scripted outcome. No network. */
export class FakeProvider implements EvidenceProvider {
  requests: ProviderRequest[] = [];
  constructor(private readonly respond: (req: ProviderRequest) => ProviderOutcome | Promise<ProviderOutcome>) {}
  async call(req: ProviderRequest): Promise<ProviderOutcome> {
    this.requests.push(req);
    return this.respond(req);
  }
  static returning(out: ModelOutput | string): FakeProvider {
    return new FakeProvider(() => ({
      kind: "output",
      text: typeof out === "string" ? out : JSON.stringify(out),
      responseId: "resp_fake_1",
    }));
  }
}

export const testConfig: AdapterConfig = {
  model: "test-model",
  timeoutMs: 5_000,
  maxOutputTokens: 1_500,
  maxTaskChars: 8_000,
};
