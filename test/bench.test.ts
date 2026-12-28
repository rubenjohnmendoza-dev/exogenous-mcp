/** Real servers and real faults. Uses only development scenarios, so that the held-out set stays unseen. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runSet, type Result } from "../src/bench/run.ts";
import { dev, type Scenario } from "../src/bench/scenarios.ts";
import { book, reserve } from "../src/plan/adapters.ts";
import type { Arm } from "../src/plan/arms.ts";
import type { Row } from "../src/probe/harness.ts";
import { load } from "../src/probe/report.ts";

const run = async (id: string, arm: Arm, rows?: Row[]): Promise<Result> => (await runSet(dev.filter((s) => s.id === id), 1, 1, [arm], rows)).results[0]!;

describe("benchmark", { concurrency: 6 }, () => {
  test("the faults are real: naive retry duplicates, loses races and leaves things behind", async () => {
    const [a, b, c, d] = await Promise.all([run("d02", "naive"), run("d07", "naive"), run("d08", "naive"), run("d05", "naive")]);
    assert.deepEqual([a.duplicates, b.wrongRace, c.leftover, d.duplicates], [1, 1, 1, 1]);
    assert.deepEqual(a.faults, ["answer lost (reserve)"]);
  });
  test("the repaired plans get the same cases right", async () => {
    for (const r of await Promise.all(["d02", "d03", "d05", "d07", "d09", "d11", "d13"].map((id) => run(id, "repaired")))) assert.deepEqual([r.right, r.status, r.falseBlock], [true, "completed", 0], r.scenario);
  });
  test("a reaction outlives the recall, unless the shipment goes last", async () => {
    const [bad, good] = await Promise.all([run("d04", "contracts"), run("d04", "repaired")]);
    assert.deepEqual([bad.phantom, bad.counts["ship"]], [1, 0]);
    assert.deepEqual([good.phantom, good.status, good.reacted], [0, "undone", []]);
  });
  test("no safe plan: nothing is started", async () => {
    const r = await run("d10", "repaired");
    assert.deepEqual([r.status, r.counts["ship"], r.repair, r.falseBlock], ["refused to start", 0, "no safe plan", 1]);
  });
  test("an undo that is believed to be harmless when repeated creates stock from nothing, and the grading sees it", async () => {
    const s: Scenario = { id: "t1", about: "", expected: "undone", faults: [{ kind: "undo answer lost", step: "r" }], steps: [reserve("r", "undo-twice", "T1", 2), book("b", "T", { table: "no_such_table" })] };
    const { results } = await runSet([s], 1, 2, ["annotations", "repaired"]);
    assert.deepEqual(results.map((r) => [r.arm, r.status, r.notRestored, r.right]), [["annotations", "undone", 1, false], ["repaired", "person", 0, true]]);
  });
  test("the person's no is respected", async () => {
    const r = await run("d14", "repaired");
    assert.deepEqual([r.status, r.counts, r.approvalsAsked], ["undone", { reserve: 0, ship: 0 }, 1]);
  });
  test("a crash is survived without a second booking", async () => {
    const r = await run("d06", "repaired");
    assert.deepEqual([r.status, r.counts], ["completed", { reserve: 1, book: 1, log: 1 }]);
  });
  // If the contracts are wrong, the plans are wrong. The benchmark has to show it.
  const corrupt = (server: string, tool: string, trials: string[], facts: Record<string, boolean>) => load().map((r) => (r.kind === "trial" && r.server === server && r.tool === tool && trials.includes(r.trial) ? { ...r, facts: { ...r.facts, ...facts } } : r));
  test("corrupted contract: a racy tool is called safe", async () => {
    assert.equal((await run("d07", "repaired", corrupt("mock-reversible/racy", "reserve_stock", ["R1", "R2"], { stateFits: true, answersFit: true }))).wrongRace, 1);
  });
  test("corrupted contract: a visible shipment is called invisible", async () => {
    assert.equal((await run("d04", "repaired", corrupt("mock-irreversible/recall", "send_shipment", ["O1"], { told: false }))).phantom, 1);
  });
  test("corrupted contract: an early notice is called punctual", async () => {
    assert.equal((await run("d10", "repaired", corrupt("mock-irreversible/early-notice", "send_shipment", ["O1"], { early: false }))).status, "completed");
  });
});
