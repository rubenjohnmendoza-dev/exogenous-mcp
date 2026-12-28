import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Step } from "../src/plan/adapters.ts";
import type { Caps } from "../src/plan/caps.ts";
import { Crash, Mediator, type Event, type Guarded, type Kind } from "../src/plan/mediator.ts";
import type { Guards } from "../src/plan/model.ts";
import { grade } from "../src/bench/grade.ts";

const dir = mkdtempSync(join(tmpdir(), "mediator-")); after(() => rmSync(dir, { recursive: true, force: true }));
const caps: Caps = { key: true, lookup: true, undo: "plain", undoRepeatSafe: true, dup: true, retryError: false, raceUnsafe: false, visible: false, early: false };
const guards: Guards = { mode: "lookup", gate: false, undo: true, snapshot: false, undoRetry: true, ledger: true, exclusive: false };
const ok = (id = "x"): CallToolResult => ({ content: [], structuredContent: { id } }), no: CallToolResult = { content: [{ type: "text", text: "NO" }], isError: true };
const step = (id: string): Step => ({
  id, server: "s", tool: `do_${id}`, keyParameter: "key", call: () => ({ name: `do_${id}`, args: {} }), look: { call: () => ({ name: `look_${id}`, args: {} }), there: (r) => (r.structuredContent?.["found"] ? ok("found") : undefined) },
  save: () => ({ name: `save_${id}`, args: {} }), undo: (_c, a, saved) => ({ name: `undo_${id}`, args: { id: a.structuredContent?.["id"], old: saved?.structuredContent?.["id"] } }), count: () => 0,
});
let files = 0;
/** `script` lists the answers for each call name. Without one, the call works. "crash" stops the worker after the call. */
function rig(gs: Partial<Guards>[], script: Record<string, (CallToolResult | undefined | "crash")[]> = {}, o: { cap?: number; durable?: boolean; person?: boolean; journal?: string } = {}) {
  const ids = gs.map((_, i) => "abc"[i]!), sent: { name: string; args: Record<string, unknown>; kind: Kind; exclusive: boolean }[] = [], log: Event[] = [], journal = o.journal ?? join(dir, `${++files}.jsonl`);
  const plan: Guarded = { budget: o.cap ?? 99, cap: true, durable: o.durable ?? true, steps: gs.map((g, i) => ({ id: ids[i]!, caps, guards: { ...guards, ...g } })) };
  const make = () => new Mediator({
    id: "p1", plan, steps: ids.map(step), context: { dir: () => dir, answers: {} }, journal, person: () => o.person ?? true, log: (e) => log.push(e),
    wire: { async send(_s, kind, call, exclusive) { sent.push({ ...call, kind, exclusive }); const q = script[call.name]; const r = q?.length ? q.shift() : ok(`${call.name}-1`); if (r === "crash") throw new Crash(); return r; } },
  });
  return { make, sent, log, journal, names: () => sent.map((x) => x.name) };
}
const found = { content: [], structuredContent: { found: true } }, nothing = { content: [], structuredContent: {} };

test("steps are sent in the order of the plan", async () => {
  const r = rig([{}, {}, {}]);
  assert.deepEqual(await r.make().run(), { status: "completed", why: "" });
  assert.deepEqual(r.names(), ["do_a", "do_b", "do_c"]);
});
test("a lost answer: it looks first, and doesn't send again if the effect is there", async () => {
  const r = rig([{}], { do_a: [undefined], look_a: [found] });
  assert.equal((await r.make().run()).status, "completed");
  assert.deepEqual(r.names(), ["do_a", "look_a"]);
});
test("nothing found: it looks a second time before it sends again", async () => {
  const r = rig([{}], { do_a: [undefined], look_a: [nothing, nothing] }), t = Date.now();
  assert.equal((await r.make().run()).status, "completed");
  assert.deepEqual(r.names(), ["do_a", "look_a", "look_a", "do_a"]);
  assert.ok(Date.now() - t >= 380);
  const late = rig([{}], { do_a: [undefined], look_a: [nothing, found] });
  await late.make().run();
  assert.deepEqual(late.names(), ["do_a", "look_a", "look_a"], "a stale first look causes no second effect");
});
test("lookup-person: found is enough, not found goes to a person", async () => {
  const r = rig([{ mode: "lookup-person" }], { do_a: [undefined], look_a: [nothing, nothing] }), out = await r.make().run();
  assert.deepEqual([out.status, r.names().filter((n) => n === "do_a").length], ["person", 1]);
  assert.match(out.why, /^unknown/);
});
test("person: no retry at all", async () => {
  const r = rig([{ mode: "person" }], { do_a: [undefined] });
  assert.equal((await r.make().run()).status, "person");
  assert.deepEqual(r.names(), ["do_a"]);
});
test("key: the same key every time, and a different one for each step and plan", async () => {
  const r = rig([{ mode: "key" }, { mode: "key" }], { do_a: [undefined, undefined, ok()] });
  await r.make().run();
  assert.deepEqual(r.sent.map((x) => x.args["key"]), ["p1:a", "p1:a", "p1:a", "p1:b"]);
  const plain = rig([{}]); await plain.make().run();
  assert.equal("key" in plain.sent[0]!.args, false);
});
test("approval: without a yes, nothing is sent, and earlier steps are undone", async () => {
  const r = rig([{}, { gate: true }], {}, { person: false }), m = r.make();
  assert.equal((await m.run()).status, "undone");
  assert.deepEqual(r.names(), ["do_a", "undo_a"]);
  const yes = rig([{ gate: true }]); await yes.make().run();
  assert.deepEqual(yes.names(), ["do_a"]);
});
test("a refusal undoes the steps before it, last one first, and not the refused one", async () => {
  const r = rig([{}, {}, {}], { do_c: [no] });
  assert.equal((await r.make().run()).status, "undone");
  assert.deepEqual(r.names(), ["do_a", "do_b", "do_c", "undo_b", "undo_a"]);
  assert.equal(r.sent.at(-1)!.args["id"], "do_a-1", "the undo gets the answer of its own step");
});
test("no undo in the plan: none is sent", async () => {
  const r = rig([{ undo: false }, {}], { do_b: [no] });
  await r.make().run();
  assert.deepEqual(r.names(), ["do_a", "do_b"]);
});
test("the old value is saved before the step and given to the undo", async () => {
  const r = rig([{ snapshot: true }, {}], { save_a: [ok("old")], do_b: [no] });
  await r.make().run();
  assert.deepEqual(r.names(), ["save_a", "do_a", "do_b", "undo_a"]);
  assert.equal(r.sent.at(-1)!.args["old"], "old");
});
test("an undo without an answer: sent again only if the plan allows it", async () => {
  const again = rig([{}, {}], { do_b: [no], undo_a: [undefined, ok()] });
  assert.equal((await again.make().run()).status, "undone");
  assert.equal(again.names().filter((n) => n === "undo_a").length, 2);
  const once = rig([{ undoRetry: false }, {}], { do_b: [no], undo_a: [undefined, ok()] });
  assert.equal((await once.make().run()).status, "person");
  assert.equal(once.names().filter((n) => n === "undo_a").length, 1);
});
test("a failed undo goes to a person and is never called done", async () => {
  assert.deepEqual(await rig([{}, {}], { do_b: [no], undo_a: [no] }).make().run(), { status: "person", why: "undo: failed" });
});
test("the budget stops the plan", async () => {
  const r = rig([{ mode: "blind" }], { do_a: [undefined, undefined, undefined] }, { cap: 2 });
  assert.equal((await r.make().run()).status, "person");
  assert.equal(r.names().length, 2);
});
test("a crash after the effect: the next worker looks, and carries on from there", async () => {
  const r = rig([{}, {}], { do_b: ["crash"], look_b: [found] });
  await assert.rejects(r.make().run(), Crash);
  assert.equal((await r.make().run()).status, "completed");
  assert.deepEqual(r.names(), ["do_a", "do_b", "look_b"]);
});
test("a crash during an undo: it isn't sent twice if that could do harm", async () => {
  const r = rig([{ undoRetry: false }, {}], { do_b: [no], undo_a: ["crash"] });
  await assert.rejects(r.make().run(), Crash);
  assert.equal((await r.make().run()).status, "person");
  assert.equal(r.names().filter((n) => n === "undo_a").length, 1);
});
test("an approval and the call count survive a crash", async () => {
  const r = rig([{ gate: true }, {}], { do_a: ["crash"], look_a: [found] }, { cap: 1 });
  await assert.rejects(r.make().run(), Crash);
  const m = r.make();
  assert.deepEqual([(await m.run()).why, r.names()], ["no calls left", ["do_a", "look_a"]]);
});
test("without a durable record, a crash starts everything again", async () => {
  const r = rig([{}, {}], { do_b: ["crash"] }, { durable: false });
  await assert.rejects(r.make().run(), Crash); await r.make().run();
  assert.deepEqual(r.names(), ["do_a", "do_b", "do_a", "do_b"]);
});
test("the record is written before the call goes out", async () => {
  const r = rig([{}], { do_a: ["crash"] });
  await assert.rejects(r.make().run(), Crash);
  assert.match(readFileSync(r.journal, "utf8"), /"sent"/);
});
test("repeats by the agent: recognised, sent with the same key, or passed on", async () => {
  const known = rig([{}]), m = known.make(); await m.run();
  assert.deepEqual([await m.repeat("a"), known.names().length], ["recognised", 1]);
  const keyed = rig([{ mode: "key", ledger: false }]), k = keyed.make(); await k.run(); await k.repeat("a");
  assert.deepEqual(keyed.sent.map((x) => x.args["key"]), ["p1:a", "p1:a"]);
  const open = rig([{ ledger: false }]), o = open.make(); await o.run();
  assert.deepEqual([await o.repeat("a"), open.names().length], ["sent again", 2]);
});
test("exclusive calls are marked as such, and the trace names plan, tool, contract and guards", async () => {
  const r = rig([{ exclusive: true }]); await r.make().run();
  assert.equal(r.sent[0]!.exclusive, true);
  assert.deepEqual([r.log[0]!.plan_id, r.log[0]!.tool, r.log[0]!.outcome, r.log[0]!.flags, r.log[0]!.guards!.exclusive], ["p1", "s do_a", "works", caps, true]);
});

test("grading counts what is there, not what the plan says", () => {
  const steps = [step("a"), step("b")], g = (o: Partial<Parameters<typeof grade>[0]>) => grade({ steps, expected: "complete", outcome: { status: "completed", why: "" }, counts: { a: 1, b: 1 }, reacted: [], approved: [], strict: [], repeatDidHarm: false, collisionWrong: false, asBefore: false, ...o });
  assert.equal(g({}).right, true);
  assert.equal(g({ counts: { a: 3, b: 1 } }).duplicates, 2);
  assert.equal(g({ repeatDidHarm: true }).duplicates, 1);
  assert.deepEqual([g({ counts: { a: 1, b: 0 } }).lost, g({ counts: { a: 1, b: 0 } }).falseBlock], [1, 0]);
  const person = g({ counts: { a: 1, b: 0 }, outcome: { status: "person", why: "unknown: x" } });
  assert.deepEqual([person.lost, person.falseBlock, person.unknown, person.right], [0, 1, 1, true]);
  assert.equal(g({ counts: { a: 1, b: 1 }, outcome: { status: "person", why: "unknown: x" } }).falseBlock, 0, "nothing was held back");
  assert.equal(g({ counts: { a: 0, b: 0 }, outcome: { status: "refused to start", why: "" } }).falseBlock, 1);
  const undone = { expected: "undone" as const, outcome: { status: "undone" as const, why: "" } };
  assert.equal(g({ ...undone, counts: { a: 1, b: 0 } }).leftover, 1);
  assert.equal(g({ ...undone, counts: { a: 0, b: 0 }, reacted: ["a"] }).phantom, 1);
  assert.deepEqual([g({ ...undone, counts: { a: 0, b: 0 }, asBefore: true }).right, g({ ...undone, counts: { a: 0, b: 0 } }).notRestored, g({ ...undone, counts: { a: 1, b: 0 } }).notRestored, g({}).notRestored], [true, 1, 0, 0]);
  assert.equal(g({ reacted: ["a"] }).phantom, 0);
  assert.deepEqual([g({ strict: ["a"] }).unapproved, g({ strict: ["a"], approved: ["a"] }).unapproved], [1, 0]);
  assert.equal(g({ collisionWrong: true }).right, false);
});
