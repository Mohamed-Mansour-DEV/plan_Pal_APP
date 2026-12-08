/**
 * Review of PR #14: classification and task editing must lock rows in the SAME
 * order, otherwise two concurrent transactions can deadlock (each holding one
 * row and waiting for the other).
 *
 * This drives the team's real `patchTask` (tasks.ts) and DC-010's
 * `saveClassification` against a recording client and compares the order in
 * which each one first locks a table's row (SELECT ... FOR UPDATE/SHARE, UPDATE,
 * or an upsert). Any pair of tables both touch must be locked in the same order.
 */
import { describe, expect, it } from "vitest";
import type { Classification } from "../../../apps/api/src/modules/classification/policy-service.js";
import { saveClassification } from "../../../apps/api/src/modules/domain/classifications.js";
import type { Client } from "../../../apps/api/src/modules/domain/http.js";
import { patchTask } from "../../../apps/api/src/modules/domain/tasks.js";

const OWNER = "11111111-1111-4111-8111-111111111111";
const TASK = "c0000000-0000-4000-8000-000000000040";

/** First row-lock per table, in order. Every query gets a row that satisfies both code paths. */
function recordingClient() {
  const order: string[] = [];
  const lock = (table: string) => { if (!order.includes(table)) order.push(table); };
  const row = {
    version: 7, context_version: 4, schedule_version: 5, value: { id: TASK },
    important: null, urgent: null, quadrant: null, state: "manual_required", important_lock: false, urgent_lock: false,
    status: "open", archived_at: null,
  };
  const client = {
    async query(sql: string) {
      const text = sql.replace(/\s+/g, " ");
      const selected = /\bFROM (\w+)\b[^;]*\bFOR (?:UPDATE|SHARE)\b/i.exec(text);
      const updated = /^\s*UPDATE (\w+)/i.exec(text);
      const upserted = /^\s*INSERT INTO (\w+)\b[^;]*\bON CONFLICT\b[^;]*\bDO UPDATE\b/i.exec(text);
      const m = selected ?? updated ?? upserted;
      if (m) lock(m[1]!);
      return { rows: [row], rowCount: 1 };
    },
  };
  return { client, order };
}

/** For every pair of tables both sequences lock, the relative order is the same. */
function sameRelativeOrder(a: string[], b: string[]) {
  const common = a.filter((t) => b.includes(t));
  return common.every((x, i) => common.slice(i + 1).every((y) => b.indexOf(x) < b.indexOf(y)));
}

const classification: Classification = {
  task_id: TASK, important: true, urgent: false, quadrant: "Q2", state: "classified", source: "evidence_policy",
  explanation: "Q2 Schedule.", reason_codes: ["quadrant.Q2"], evidence_refs: [], policy_version: "dc010-policy-1",
  context_version: 4, model_id: "test-model", classified_at: "2026-12-07T10:00:00Z",
  important_lock: false, urgent_lock: false, stale: false, evidence: null,
};

describe("lock order: classification save vs. task editing (deadlock safety)", () => {
  it("both lock user_profiles -> tasks -> classifications", async () => {
    const edit = recordingClient();
    await patchTask(edit.client as unknown as Client, OWNER, TASK, { expected_version: 7, title: "Edited title" });

    const save = recordingClient();
    expect(await saveClassification(save.client as unknown as Client, OWNER, classification, 7, 5)).toBe("saved");

    expect(edit.order.slice(0, 3)).toEqual(["user_profiles", "tasks", "classifications"]);
    expect(save.order.slice(0, 3)).toEqual(["user_profiles", "tasks", "classifications"]);
    expect(sameRelativeOrder(save.order, edit.order)).toBe(true);
    expect(sameRelativeOrder(edit.order, save.order)).toBe(true);
  });

  it("the check itself detects the reviewed (opposite) order", () => {
    expect(sameRelativeOrder(["tasks", "user_profiles", "classifications"], ["user_profiles", "tasks", "classifications"])).toBe(false);
  });
});
