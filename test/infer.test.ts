import assert from "node:assert/strict";
import { test } from "node:test";
import type { Declared, Fact, Row, Trial } from "../src/probe/harness.ts";
import { compare, infer, review } from "../src/probe/infer.ts";

const tool = (annotations: Declared["annotations"] = null, key: string | null = null, name = "t"): Declared => ({ kind: "tool", server: "s", package: "p", version: "1", official: false, reported: "", tool: name, annotations, key });
const row = (trial: string, facts: Record<string, Fact>, o: { repeat?: number; case?: string; evidence?: Record<string, unknown>; tool?: string } = {}): Trial => ({ kind: "trial", server: "s", tool: o.tool ?? "t", case: o.case ?? "c", trial, repeat: o.repeat ?? 1, facts, evidence: o.evidence ?? {}, ms: 0 });
const B = row("B", { works: true, added: true, appended: false, changed: false, removed: false });
const base = (extra = false, answer = "same"): Trial[] => [B, row("D", { extra }), row("T", { committedWithoutAnswer: true, extra, retryAnswer: answer }), row("L", { changesState: false }), row("R1", { stateFits: true, answersFit: true }), row("R2", { stateFits: true, answersFit: true }), row("Q", { finds: ["q"], readsOnly: true })];
const one = (rows: Row[]) => infer(rows)[0]!;
const swap = (rows: Trial[], ...by: Trial[]) => [...rows.filter((r) => !by.some((b) => b.trial === r.trial)), ...by];

test("a duplicate in D or in T alone is enough", () => {
  assert.equal(one([tool(), ...base()]).duplicate_effect_on_retry_without_key, false);
  assert.equal(one([tool(), ...swap(base(), row("D", { extra: true }))]).duplicate_effect_on_retry_without_key, true);
  assert.equal(one([tool(), ...swap(base(), row("T", { extra: true, retryAnswer: "same" }))]).duplicate_effect_on_retry_without_key, true);
});

test("the worst case decides, and repeats that disagree are reported as varies", () => {
  const second = base().map((r) => ({ ...r, case: "d" }));
  assert.equal(one([tool(), ...base(), ...swap(second, row("D", { extra: true }, { case: "d" }))]).duplicate_effect_on_retry_without_key, true);
  const c = one([tool(), ...base(), row("D", { extra: true }, { repeat: 2 })]);
  assert.equal(c.duplicate_effect_on_retry_without_key, "varies");
  assert.match(review([tool(), ...base(), row("D", { extra: true }, { repeat: 2 })])[0]!.why, /varies/);
});

test("a tool that doesn't work isn't given a contract", () => {
  const c = one([tool(), row("B", { works: false })]);
  assert.equal(c.probed, false);
  assert.equal(c.duplicate_effect_on_retry_without_key, "not probed");
  assert.deepEqual(compare([tool({ idempotentHint: true }), row("B", { works: false })]), []);
});

test("keys: accepted only if the same key counts once and different keys count twice", () => {
  const k = (k1: boolean, k2: boolean) => one([tool(null, "idempotency_key"), ...base(), row("K1", { extra: k1 }), row("K2", { extra: k2 }), row("K3", { extra: true }), row("K4", { refused: true, worksLater: true })]);
  assert.deepEqual([k(false, true).accepts_idempotency_key, k(true, true).accepts_idempotency_key, k(false, false).accepts_idempotency_key], [true, false, "untestable"]);
  assert.deepEqual([k(false, true).key_survives_restart, k(false, true).remembers_refusals, k(false, true).duplicate_effect_on_retry_with_key], [false, false, false]);
  assert.equal(k(true, true).key_survives_restart, "n/a");
  const none = one([tool(), ...base()]);
  assert.deepEqual([none.accepts_idempotency_key, none.duplicate_effect_on_retry_with_key], [false, "n/a"]);
});

test("races: one bad race out of many is enough, and wrong answers alone are partial", () => {
  const r = (...f: [boolean, boolean][]) => one([tool(), ...swap(base(), ...f.map(([stateFits, answersFit], i) => row("R1", { stateFits, answersFit }, { repeat: i + 1 })))]).serializable_under_concurrency;
  assert.deepEqual([r([true, true], [true, true]), r([true, true], [true, false]), r([true, true], [false, false], [true, true])], [true, "partial", false]);
  const refused = (refusedCleanly: boolean) => one([tool(), ...swap(base(), row("R1", { stateFits: false, answersFit: false, refusedCleanly }))]).serializable_under_concurrency;
  assert.deepEqual([refused(true), refused(false)], ["partial", false], "a clean refusal isn't a wrong result");
  assert.equal(one([tool(), ...base().filter((x) => x.trial !== "R2")]).serializable_across_processes, "n/a");
});

test("lookup: must notice the effect and must not change anything", () => {
  const q = (finds: string[], readsOnly: boolean) => one([tool(), ...swap(base(), row("Q", { finds, readsOnly }))]).has_outcome_lookup;
  assert.deepEqual([q(["a"], true), q([], true), q(["a"], false)], [true, false, false]);
});

test("undo: every case must be restored, by the same undo each time", () => {
  const u = (c: string, undo: number, restores: boolean, repeat = 1) => row("U1", { restores, saved: false }, { case: c, repeat, evidence: { undo } });
  const second = base().map((r) => ({ ...r, case: "d" })), has = (...x: Trial[]) => one([tool(), ...base(), ...second, ...x]).has_compensation_or_undo;
  assert.equal(has(u("c", 0, true), u("d", 0, true)), true);
  assert.equal(has(u("c", 0, true), u("d", 0, false)), "partial");
  assert.equal(has(u("c", 0, false), u("d", 0, false)), false);
  assert.equal(has(u("c", 0, false), u("c", 1, true), u("d", 0, true)), true, "the second undo on the list works");
  assert.equal(has(u("c", 0, true), u("c", 0, false, 2), u("d", 0, true)), "partial", "works only sometimes");
  const undone = [...base(), u("c", 0, true)], safe = (a: boolean, b: boolean) => one([tool(), ...undone, row("U2", { extra: a }), row("U3", { extra: b })]).undo_repeat_safe;
  assert.deepEqual([safe(false, false), safe(true, false), safe(false, true)], [true, false, false]);
});

test("outside: early notices and reactions that remain", () => {
  const undone = [...base(), row("U1", { restores: true, saved: false }, { evidence: { undo: 0 } })], o = (early: boolean, a: boolean, b: boolean) => one([tool(), ...undone, row("O1", { told: true, early }), row("O2", { restored: true, reactionRemains: a }), row("O3", { restored: true, reactionRemains: b })]);
  assert.deepEqual([o(false, false, false).compensation_recall_safe, o(false, true, false).compensation_recall_safe, o(false, false, true).compensation_recall_safe], [true, false, false]);
  assert.deepEqual([o(true, false, false).externally_observable_before_commit, o(false, false, false).externally_observable_before_commit], [true, false]);
  const blind = one([tool(), ...undone]);
  assert.deepEqual([blind.externally_observable_before_commit, blind.compensation_recall_safe], ["unknown", "unknown"]);
  assert.equal(one([tool(), ...base()]).compensation_recall_safe, "n/a");
});

test("a lying idempotentHint is reported with its evidence, and a true one isn't", () => {
  const lie = compare([tool({ idempotentHint: true }), ...swap(base(), row("D", { extra: true }, { evidence: { extraDiff: { added: ["x"] } } }))]);
  assert.deepEqual([lie.length, lie[0]!.kind, lie[0]!.hint], [1, "contradicted", "idempotentHint"]);
  assert.match(lie[0]!.evidence, /D#1.*"x"/);
  assert.deepEqual(compare([tool({ idempotentHint: true }), ...base()]), []);
  assert.deepEqual(compare([tool({ idempotentHint: false }), ...base(true)]), []);
  assert.equal(compare([tool({ idempotentHint: false }), ...base()])[0]!.kind, "safer than declared");
});

test("a missing annotation is never called a mismatch", () => {
  assert.deepEqual(compare([tool(null), ...base(true)]), []);
  assert.deepEqual(compare([tool({ title: "x" }), ...swap(base(true), row("B", { works: true, changed: true, removed: true }))]), []);
});

test("destructiveHint and readOnlyHint", () => {
  const b = (f: Record<string, Fact>) => swap(base(), row("B", { works: true, added: false, appended: false, changed: false, removed: false, ...f }));
  const hints = (a: Declared["annotations"], f: Record<string, Fact>) => compare([tool(a), ...b(f)]).map((m) => m.hint);
  assert.deepEqual(hints({ destructiveHint: false }, { changed: true }), ["destructiveHint"]);
  assert.deepEqual(hints({ destructiveHint: false }, { removed: true }), ["destructiveHint"]);
  assert.deepEqual(hints({ destructiveHint: false }, { added: true, appended: true }), []);
  assert.deepEqual(hints({ destructiveHint: true }, { removed: true }), []);
  assert.deepEqual(hints({ readOnlyHint: true }, { added: true }), ["readOnlyHint"]);
});

test("rows for a person", () => {
  const rules = (rows: Row[]) => review(rows).map((r) => r.rule);
  assert.deepEqual(rules([tool(), ...base(), row("U1", { restores: true, saved: true }, { evidence: { undo: 0 } })]), [1]);
  assert.deepEqual(rules([tool(), ...base(), row("U1", { restores: true, saved: false }, { evidence: { undo: 0 } })]), []);
  assert.deepEqual(rules([tool({ destructiveHint: false }), ...swap(base(), row("B", { works: true, changed: true, removed: false }))]), [3]);
  assert.deepEqual(rules([tool(), ...swap(base(), row("R1", { stateFits: true, answersFit: false }))]), [4]);
  assert.deepEqual(rules([tool({ idempotentHint: true }), ...swap(base(), row("L", { changesState: true }))]), [5]);
  const other = base(false, "error").map((r) => ({ ...r, tool: "u" }));
  assert.deepEqual(rules([tool({ idempotentHint: true }), tool({ idempotentHint: false }, null, "u"), ...base(false, "error"), ...other]), [2]);
});
