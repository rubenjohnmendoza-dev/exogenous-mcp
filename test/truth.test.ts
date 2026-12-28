/** The mocks' real contracts, written by hand from their source. The probe has to find them out by itself. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { probe, sandbox, TIMES } from "../src/probe/harness.ts";
import { compare, infer, type Contract } from "../src/probe/infer.ts";
import { MOCKS } from "../src/probe/specs.ts";

type Truth = Partial<Omit<Contract, "server" | "tool" | "official">>;
const plain: Truth = {
  probed: true, key_parameter: null, accepts_idempotency_key: false, has_outcome_lookup: true, has_compensation_or_undo: true, duplicate_effect_on_retry_without_key: true, duplicate_effect_on_retry_with_key: "n/a",
  late_duplicate_changes_state: true, key_survives_restart: "n/a", remembers_refusals: "n/a", serializable_under_concurrency: true, serializable_across_processes: true, undo_repeat_safe: true,
  externally_observable_before_commit: "unknown", compensation_recall_safe: "unknown", retry_answer: "different",
};
const noUndo: Truth = { has_compensation_or_undo: false, undo_repeat_safe: "n/a", compensation_recall_safe: "n/a" };
/** Releasing is harmless to repeat, and reserving again gives a new reservation, not the old one. */
const release: Truth = { ...plain, ...noUndo, duplicate_effect_on_retry_without_key: false, late_duplicate_changes_state: false, retry_answer: "same" };
const keyed: Truth = { key_parameter: "idempotency_key", accepts_idempotency_key: true, duplicate_effect_on_retry_with_key: false, key_survives_restart: true, remembers_refusals: true };
const outside: Truth = { ...plain, ...noUndo, externally_observable_before_commit: false };
const quiet: Truth = { ...release, externally_observable_before_commit: false };

const truth: Record<string, Truth> = {
  "mock-reversible/honest reserve_stock": { ...plain, ...keyed },
  "mock-reversible/no-key reserve_stock": { ...plain, has_outcome_lookup: false },
  "mock-reversible/no-key release_stock": { ...release, has_outcome_lookup: false },
  "mock-reversible/ignores-key reserve_stock": { ...plain, key_parameter: "idempotency_key", duplicate_effect_on_retry_with_key: true },
  "mock-reversible/forgetful reserve_stock": { ...plain, ...keyed, key_survives_restart: false, remembers_refusals: false },
  "mock-reversible/racy reserve_stock": { ...plain, serializable_under_concurrency: false, serializable_across_processes: false },
  "mock-reversible/undo-fails reserve_stock": { ...plain, ...noUndo },
  "mock-reversible/undo-twice reserve_stock": { ...plain, undo_repeat_safe: false },
  "mock-reversible/undo-twice release_stock": { ...release, duplicate_effect_on_retry_without_key: true, late_duplicate_changes_state: true },
  "mock-reversible/slow reserve_stock": plain,
  "mock-reversible/busy reserve_stock": { ...plain, serializable_under_concurrency: "partial", serializable_across_processes: "partial" },
  "mock-irreversible/honest send_shipment": outside,
  "mock-irreversible/early-notice send_shipment": { ...outside, externally_observable_before_commit: true },
  "mock-irreversible/recall send_shipment": { ...plain, externally_observable_before_commit: false, compensation_recall_safe: false },
  "mock-irreversible/recall recall_shipment": quiet,
  "mock-irreversible/hold send_shipment": { ...plain, externally_observable_before_commit: false, compensation_recall_safe: true },
  "mock-irreversible/hold recall_shipment": quiet,
  "mock-irreversible/hold confirm_shipment": quiet,
};
for (const p of ["honest", "ignores-key", "forgetful", "racy", "slow", "busy"]) truth[`mock-reversible/${p} release_stock`] = release;

test("the probe finds the true contract of every mock profile", async () => {
  TIMES.repeats = 1; TIMES.races = 2;
  const rows = await probe(MOCKS, sandbox()), found = infer(rows);
  assert.equal(new Set(found.map((c) => c.server)).size, 13);
  for (const c of found) {
    const { server, tool, official: _, ...contract } = c, id = `${server} ${tool}`;
    if (id === "mock-reversible/undo-fails release_stock") { assert.equal(c.probed, false, "a tool that always fails can't be probed"); continue; }
    assert.ok(truth[id], `no truth written for ${id}`);
    assert.deepEqual(contract, truth[id], id);
  }
  // The two lies in the mocks, and nothing else.
  assert.deepEqual(compare(rows).filter((m) => m.kind === "contradicted").map((m) => `${m.server} ${m.tool} ${m.hint}`), ["mock-reversible/ignores-key reserve_stock idempotentHint", "mock-reversible/undo-twice release_stock idempotentHint"]);
});
