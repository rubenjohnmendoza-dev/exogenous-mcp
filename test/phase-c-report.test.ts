import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DOCS, fill, results, tables, wilson } from "../src/bench/report.ts";
import { TRIALS } from "../src/bench/run.ts";
import * as sets from "../src/bench/scenarios.ts";
import { ARMS } from "../src/plan/arms.ts";
import { plans } from "../src/plan/export.ts";

const lf = (f: string) => readFileSync(f, "utf8").replaceAll("\r\n", "\n");

test("the documents show what the raw results give", () => { const t = tables(); for (const d of DOCS) assert.equal(fill(lf(d), t), lf(d), d); });

test("every scenario ran on every arm, as often as the method says, and every planned fault was injected at least once", () => {
  for (const [name, list] of Object.entries(sets)) {
    const r = results(name);
    assert.equal(r.length, list.length * ARMS.length * TRIALS, name);
    for (const s of list) for (const f of s.faults) if ("step" in f) assert.ok(r.some((x) => x.scenario === s.id && x.faults.includes(`${f.kind} (${f.step})`)), `${s.id}: ${f.kind}`);
  }
});

test("the stored plans are what the repair gives today, and TLC agreed on all of them", () => {
  const now = plans(), tlc = JSON.parse(lf("data/plans-tlc.json")) as { id: string; agrees: boolean; safe: boolean; distinct: number }[];
  assert.deepEqual(JSON.parse(lf("data/plans.json")), JSON.parse(JSON.stringify(now.tlc)));
  assert.deepEqual(JSON.parse(lf("data/repairs.json")), JSON.parse(JSON.stringify(now.repairs)));
  assert.deepEqual(tlc.map((t) => t.id), now.tlc.map((p) => p.id));
  for (const [i, t] of tlc.entries()) { assert.equal(t.agrees, true); if (t.safe) assert.equal(t.distinct, now.tlc[i]!.states); }
});

test("statements in the text hold", () => {
  const all = [...results("heldout"), ...results("heldout2")], of = (arm: string) => all.filter((r) => r.arm === arm), sum = (arm: string, k: "phantom" | "duplicates" | "lost" | "leftover" | "unapproved" | "wrongRace" | "approvalsAsked") => of(arm).reduce((n, r) => n + r[k], 0);
  assert.ok(sum("contracts", "phantom") > 0 && sum("repaired", "phantom") === 0);
  for (const k of ["duplicates", "lost", "leftover", "unapproved", "wrongRace"] as const) assert.equal(sum("contracts", k), sum("repaired", k), k);
  const harmed = (arm: string) => new Set(of(arm).filter((r) => !r.right).map((r) => r.scenario));
  assert.deepEqual([...harmed("contracts")].filter((x) => !harmed("repaired").has(x)).sort(), ["h20", "h22", "h24", "k11"]);
  assert.ok(of("repaired").filter((r) => ["h22", "h24"].includes(r.scenario)).every((r) => r.status === "refused to start"));
  assert.ok(sum("repaired", "approvalsAsked") < sum("annotations", "approvalsAsked"));
  assert.deepEqual([...new Set(of("repaired").filter((r) => !r.right).map((r) => r.scenario))].sort(), ["h19", "h27"]);
  for (const id of ["h19", "h27"]) for (const arm of ["naive", "contracts", "repaired"]) assert.ok(of(arm).filter((r) => r.scenario === id).every((r) => r.duplicates > 0));
  assert.ok(of("repaired").filter((r) => r.scenario === "h28").every((r) => r.right));
  assert.ok(of("annotations").filter((r) => r.scenario === "k01").every((r) => r.notRestored === 1));
  const early = [...results("dev"), ...all].filter((r) => ["d10", "h23"].includes(r.scenario));
  assert.ok(early.filter((r) => r.arm === "repaired").every((r) => r.falseBlock) && early.filter((r) => r.arm !== "repaired").every((r) => r.status === "completed"));
});

test("the intervals match known values", () => { const [a, b] = wilson(9, 10); assert.ok(Math.abs(a - 0.5958) < 1e-3 && Math.abs(b - 0.9821) < 1e-3); });
test("no trace or result shows this computer", () => { for (const f of ["bench-dev", "bench-heldout", "bench-heldout2", "traces-dev", "traces-heldout", "traces-heldout2"]) assert.doesNotMatch(lf(`data/${f}.jsonl`), /[A-Za-z]:\\\\+Users|\/Users\/|\/home\//); });
