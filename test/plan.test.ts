import assert from "node:assert/strict";
import { test } from "node:test";
import { capsFrom, idOf, type Caps } from "../src/plan/caps.ts";
import { checkDelegation, Gate } from "../src/plan/delegation.ts";
import { check, INVARIANTS, type Guards, type PlanModel } from "../src/plan/model.ts";
import { bare, bestMode, exhaustive, repair, type Operator, type Task } from "../src/plan/repair.ts";
import { load } from "../src/probe/report.ts";

/** A well-behaved private tool. Each test changes what it needs. */
const good: Caps = { key: false, lookup: true, undo: "plain", undoRepeatSafe: true, dup: true, retryError: false, raceUnsafe: false, visible: false, early: false };
const task = (...caps: Partial<Caps>[]): Task => ({ budget: 4 * caps.length + 2, steps: caps.map((c, i) => ({ id: `s${i + 1}`, caps: { ...good, ...c } })) });
const ops = (t: Task): string[] => repair(t).applied.map((a) => `${a.operator} ${a.step}`).sort();
/** The repaired plan with one guard taken away again. */
function without(t: Task, step: number, change: Partial<Guards>): string | undefined {
  const p = repair(t).plan; Object.assign(p.steps[step]!.guards, change);
  return check(p).violation?.invariant;
}

test("a bare plan is never safe, and the counterexample is a real path to a broken invariant", () => {
  const v = repair(task({})).first;
  assert.equal(v.safe, false);
  assert.ok(v.violation!.trace.length > 0 && v.violation!.invariant in INVARIANTS);
});

test("operator: look before a retry", () => {
  const t = task({});
  assert.ok(ops(t).includes("lookup-before-retry s1"));
  assert.equal(without(t, 0, { mode: "blind" }), "AtMostOnce");
});
test("operator: stable key, only if the tool really honours it", () => {
  assert.equal(repair(task({ key: true })).plan.steps[0]!.guards.mode, "key");
  assert.equal(without(task({ key: true }), 0, { mode: "blind" }), "AtMostOnce");
  assert.notEqual(repair(task({ key: false })).plan.steps[0]!.guards.mode, "key");
  assert.equal(without(task({}), 0, { mode: "key" }), "AtMostOnce", "a key that the server ignores doesn't help");
});
test("operator: recognise repeats", () => {
  assert.ok(ops(task({})).includes("recognise-repeats s1"));
  assert.equal(without(task({}), 0, { ledger: false }), "AtMostOnce");
});
test("operator: one at a time", () => {
  const t = task({ raceUnsafe: true });
  assert.ok(ops(t).includes("one-at-a-time s1"));
  assert.equal(without(t, 0, { exclusive: false }), "RightResult");
  assert.ok(!ops(task({})).includes("one-at-a-time s1"), "not added where it isn't needed");
});
test("operator: the visible step goes last", () => {
  const r = repair(task({ visible: true }, {}));
  assert.deepEqual([r.status, r.plan.steps.map((s) => s.id)], ["repaired", ["s2", "s1"]]);
  const back = { ...r.plan, steps: [r.plan.steps[1]!, r.plan.steps[0]!] };
  assert.equal(check(back).safe, false);
});
test("operator: undo, with the old value saved if the undo needs it", () => {
  assert.ok(ops(task({}, {})).includes("add-undo s1"));
  assert.equal(without(task({}, {}), 0, { undo: false }), "NothingLeft");
  const t = task({ undo: "snapshot" }, {});
  assert.ok(ops(t).includes("save-old-value s1"));
  assert.equal(without(t, 0, { snapshot: false }), "RightResult");
  assert.ok(!ops(task({}, {})).includes("save-old-value s1"));
});
test("operator: an undo that does harm when repeated is sent once", () => {
  const t = task({ undoRepeatSafe: false }, {});
  assert.ok(ops(t).includes("undo-once s1"));
  assert.equal(without(t, 0, { undoRetry: true }), "AtMostOnce");
});
test("operator: a person is asked before anything visible or irreversible", () => {
  for (const c of [{ visible: true }, { undo: "none" as const }]) { assert.ok(ops(task(c)).includes("ask-first s1")); assert.equal(without(task(c), 0, { gate: false }), "ApprovalFirst"); }
  assert.ok(!ops(task({})).includes("ask-first s1"));
});
test("operator: ask a person when nobody can know", () => {
  assert.ok(ops(task({ lookup: false })).includes("ask-if-unclear s1"));
  assert.equal(repair(task({ visible: true })).plan.steps[0]!.guards.mode, "lookup-person", "a stale 'not found' may not trigger a second visible effect");
  assert.equal(without(task({ visible: true }), 0, { mode: "lookup" }), "AtMostOnce");
});
test("operator: the call budget", () => {
  const r = repair({ ...task({}, {}), budget: 3 });
  assert.ok(r.applied.some((a) => a.operator === "limit-calls"));
  assert.equal(check({ ...r.plan, cap: false }).violation?.invariant, "BudgetHolds");
});

test("no safe plan: two visible steps, a forced bad order, a notice that comes too early", () => {
  const two = repair(task({ visible: true }, { visible: true }));
  assert.equal(two.status, "no safe plan");
  assert.ok(two.tried! >= 2 && two.reason!.length > 10);
  const t = task({ visible: true }, {}); t.steps[1]!.after = ["s1"];
  assert.equal(repair(t).status, "no safe plan");
  assert.equal(repair(task({ visible: true, early: true })).status, "no safe plan");
  assert.equal(repair(task({ undo: "none" }, { undo: "none" })).status, "no safe plan");
});

test("a repair that gives up too early is found out, and never reported as 'no safe plan'", () => {
  assert.throws(() => repair(task({}), () => "I give up"), /a safe plan exists/);
  assert.equal(repair(task({ visible: true, early: true }), () => "I give up").status, "no safe plan");
});

test("every pair of real tool behaviours: the repair finds a safe plan exactly when one exists", () => {
  const kinds = new Map<string, Caps>();
  for (const [k, c] of capsFrom(load())) for (const v of [c, { ...c, visible: false, early: false }]) if (!k.startsWith("mock") || v === c) kinds.set(JSON.stringify(v), v);
  const list = [...kinds.values()];
  let safe = 0, none = 0;
  for (const a of list) for (const b of list) {
    const t = task(a, b), r = repair(t); // throws if it gives up although a safe plan exists
    if (r.status === "no safe plan") { none++; assert.equal(r.verdict.safe, false); } else { safe++; assert.equal(check(r.plan).safe, true); }
  }
  assert.equal(safe + none, list.length ** 2);
  assert.ok(safe > 100 && none > 100);
});

test("the repair is minimal: taking any single guard away makes the plan unsafe", () => {
  for (const t of [task({}, { undo: "snapshot" }, { visible: true }), task({ key: true }, { lookup: false }), task({ raceUnsafe: true, undoRepeatSafe: false }, { undo: "none" })]) {
    const r = repair(t); assert.equal(r.status, "repaired");
    for (const [i, s] of r.plan.steps.entries()) for (const [k, off] of Object.entries(bare())) {
      if (s.guards[k as keyof Guards] === off) continue;
      const p: PlanModel = structuredClone(r.plan); (p.steps[i]!.guards as unknown as Record<string, unknown>)[k] = off;
      assert.equal(check(p).safe, false, `${s.id} ${k} isn't needed`);
    }
  }
});

test("the exhaustive search respects the task's order and never uses an undo that doesn't exist", () => {
  const t = task({}, {}, {}); t.steps[2]!.after = ["s1", "s2"];
  assert.equal(exhaustive(t).tried, 2 * 8);
  assert.equal(exhaustive(task({ undo: "none" }, {})).tried, 2 * 2);
});

test("what a tool can be trusted with comes from observation, and doubt counts against it", () => {
  const rows = load(), caps = capsFrom(rows), of = (s: string, t: string) => caps.get(idOf(s, t))!;
  assert.equal(of("git", "git_add").undo, "none", "partial is no");
  assert.equal(of("git", "git_checkout").raceUnsafe, true, "partial is no");
  assert.equal(of("filesystem", "write_file").undo, "snapshot");
  assert.equal(of("filesystem", "write_file").dup, true, "harmless at once, but not later");
  assert.equal(of("mock-reversible/honest", "release_stock").dup, false);
  assert.equal(of("mock-reversible/ignores-key", "reserve_stock").key, false);
  assert.equal(of("mock-reversible/forgetful", "reserve_stock").key, false, "a key that a restart forgets isn't good enough");
  assert.equal(of("mock-reversible/honest", "reserve_stock").key, true);
  assert.equal(of("mock-irreversible/hold", "send_shipment").visible, false);
  assert.equal(of("mock-irreversible/hold", "confirm_shipment").visible, true);
  assert.equal(of("mock-irreversible/early-notice", "send_shipment").early, true);
  assert.equal(of("memory", "add_observations").visible, true, "unknown counts as visible");
  assert.equal(caps.has(idOf("mock-reversible/undo-fails", "release_stock")), false, "a tool that wasn't probed can't be used");
  const lie = rows.map((r) => (r.kind === "tool" ? { ...r, annotations: { idempotentHint: true, destructiveHint: false, readOnlyHint: true } } : r));
  const strip = (m: ReturnType<typeof capsFrom>) => JSON.stringify([...m]);
  assert.equal(strip(capsFrom(lie)), strip(caps), "a hint changes nothing");
});

test("the best way to retry depends on what the tool offers", () => {
  assert.deepEqual([{ key: true }, {}, { visible: true }, { undo: "none" as const }, { lookup: false }].map((c) => bestMode({ ...good, ...c })), ["key", "lookup", "lookup-person", "lookup-person", "person"]);
});

test("delegation: no more tools, calls or agents than allowed", () => {
  const root = { id: "a", tools: ["x", "y"], calls: 6, mayDelegate: true }, ok = [root, { id: "b", parent: "a", tools: ["x"], calls: 3 }];
  assert.deepEqual(checkDelegation(ok, 6, 3), []);
  const bad = (agents: Parameters<typeof checkDelegation>[0], budget = 6, max = 3) => assert.equal(checkDelegation(agents, budget, max).length, 1);
  bad([root, { id: "b", parent: "a", tools: ["z"], calls: 1 }]);
  bad([{ ...root, mayDelegate: false }, ok[1]!]);
  bad([root, { ...ok[1]!, calls: 7 }]);
  bad(ok, 5); bad(ok, 6, 1); bad([root, root], 12); bad([root, { ...ok[1]!, parent: "nobody" }]);
  assert.throws(() => new Gate([root, { ...ok[1]!, tools: ["z"] }], 6, 3), /Not started/);
  const g = new Gate(ok, 6, 3);
  assert.deepEqual([g.refuse("b", "x"), g.refuse("b", "x"), g.refuse("b", "x")], [undefined, undefined, undefined]);
  assert.match(g.refuse("b", "x")!, /no calls left/);
  assert.match(g.refuse("b", "y")!, /may not use/);
  assert.match(g.refuse("c", "x")!, /not a known/);
  assert.equal(g.refuse("a", "y"), undefined);
});
