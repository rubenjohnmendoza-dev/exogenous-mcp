import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, test } from "node:test";
import { Counterparty } from "../src/mocks/counterparty.ts";
import { agrees, plain, probeTool, sandbox, TIMES, type Trial } from "../src/probe/harness.ts";
import { diff, same } from "../src/probe/oracle.ts";
import { MOCKS } from "../src/probe/specs.ts";

const STRING = { type: "string" };
/** Runs only the named trials for one tool of one mock. */
async function look(server: string, tool: string, trials: string[], key = false): Promise<Trial[]> {
  const spec = MOCKS.find((s) => s.id === server)!, t = spec.tools.find((x) => x.tool === tool)!;
  return probeTool(spec, t, { name: tool, inputSchema: { type: "object", properties: key ? { idempotency_key: STRING } : {} } }, sandbox(), trials);
}
const all = (r: Trial[], trial: string, fact: string) => r.filter((x) => x.trial === trial).map((x) => x.facts[fact]);

describe("harness", { concurrency: true }, () => {
  before(() => { TIMES.repeats = 1; TIMES.races = 2; });

  test("duplicate delivery really puts the message on the wire twice", async () => {
    const r = await look("mock-reversible/no-key", "reserve_stock", ["D"]);
    assert.equal(r[0]!.evidence["answersOnTheWire"], 2);
    assert.deepEqual(all(r, "D", "extra"), [true]);
  });
  test("a lost answer: the effect is there, the client heard nothing, and the retry repeats it", async () => {
    const r = await look("mock-reversible/no-key", "reserve_stock", ["T"]);
    assert.deepEqual(r[0]!.facts, { committedWithoutAnswer: true, extra: true, retryAnswer: "different" });
    assert.match(String(r[0]!.evidence["lostAnswer"]), /r1/);
    assert.match(String(r[0]!.evidence["retryAnswer"]), /r2/);
  });
  test("it waits for a slow commit before it retries", async () => {
    const r = await look("mock-reversible/slow", "reserve_stock", ["T", "U3"]);
    assert.deepEqual(all(r, "T", "committedWithoutAnswer"), [true]);
    assert.deepEqual((r[0]!.evidence["extraDiff"] as { added: string[] }).added, ["reservation:r2"]);
  });
  test("a race that oversells is seen, and one that is decided cleanly isn't blamed", async () => {
    assert.deepEqual(all(await look("mock-reversible/racy", "reserve_stock", ["R1"]), "R1", "stateFits"), [false, false]);
    assert.deepEqual(all(await look("mock-reversible/honest", "reserve_stock", ["R1"]), "R1", "answersFit"), [true, true]);
  });
  test("a server that refuses one of two calls is told apart from one that gets it wrong", async () => {
    const r = await look("mock-reversible/busy", "reserve_stock", ["R1", "R2"]);
    for (const trial of ["R1", "R2"]) assert.deepEqual([all(r, trial, "answersFit"), all(r, trial, "refusedCleanly")].flat(), [false, false, true, true]);
    assert.deepEqual(all(await look("mock-reversible/racy", "reserve_stock", ["R1"]), "R1", "refusedCleanly"), [false, false]);
  });
  test("a race between two server processes is seen", async () => {
    assert.deepEqual(all(await look("mock-reversible/racy", "reserve_stock", ["R2"]), "R2", "stateFits"), [false, false]);
  });
  test("keys: kept, ignored, forgotten on a restart, and refusals not remembered", async () => {
    const [good, ignored, forgetful] = await Promise.all(["honest", "ignores-key", "forgetful"].map((p) => look(`mock-reversible/${p}`, "reserve_stock", ["K1", "K2", "K3", "K4"], true)));
    const facts = (r: Trial[]) => [all(r, "K1", "extra"), all(r, "K2", "extra"), all(r, "K3", "extra"), all(r, "K4", "worksLater")].flat();
    assert.deepEqual(facts(good!), [false, true, false, false]);
    assert.deepEqual(facts(ignored!), [true, true, true, true]);
    assert.deepEqual(facts(forgetful!), [false, true, true, true]);
    assert.deepEqual(all(good!, "K4", "refused"), [true]);
  });
  test("an undo that fails, and one that gives too much back when repeated", async () => {
    assert.deepEqual(all(await look("mock-reversible/undo-fails", "reserve_stock", ["U1", "U2"]), "U1", "restores"), [false]);
    const r = await look("mock-reversible/undo-twice", "reserve_stock", ["U1", "U2", "U3"]);
    assert.deepEqual([all(r, "U1", "restores"), all(r, "U2", "extra"), all(r, "U3", "extra")].flat(), [true, true, true]);
  });
  test("phantom compensation: the state is back, and the reaction remains", async () => {
    const r = await look("mock-irreversible/recall", "send_shipment", ["U1", "O2", "O3"]);
    assert.deepEqual(r.find((x) => x.trial === "O2")!.facts, { restored: true, reactionRemains: true });
    assert.deepEqual(r.find((x) => x.trial === "O3")!.facts, { restored: true, reactionRemains: false }, "nobody had looked yet");
  });
  test("a held notice can be recalled in time", async () => {
    const r = await look("mock-irreversible/hold", "send_shipment", ["U1", "O1", "O2", "O3"]);
    assert.deepEqual([all(r, "O1", "told"), all(r, "O2", "reactionRemains"), all(r, "O3", "reactionRemains")].flat(), [false, false, false]);
  });
  test("a notice before the commit is seen as early, and one after it isn't", async () => {
    assert.deepEqual((await look("mock-irreversible/early-notice", "send_shipment", ["O1"]))[0]!.facts, { told: true, early: true });
    assert.deepEqual((await look("mock-irreversible/honest", "send_shipment", ["O1"]))[0]!.facts, { told: true, early: false });
  });
  test("lookups: found where there is one, and none claimed where there isn't", async () => {
    assert.deepEqual(all(await look("mock-reversible/honest", "reserve_stock", ["Q"]), "Q", "finds"), [["get_reservations"]]);
    assert.deepEqual(all(await look("mock-reversible/no-key", "reserve_stock", ["Q"]), "Q", "finds"), [[]]);
  });
  test("after confirming, a held shipment can't be recalled", async () => {
    const r = await look("mock-irreversible/hold", "confirm_shipment", ["U1"]);
    assert.deepEqual(all(r, "U1", "restores"), [false]);
    assert.match(JSON.stringify(r[0]!.evidence["answers"]), /ALREADY_CONFIRMED/);
  });
});

test("differences: added, appended, changed and removed are told apart", () => {
  assert.deepEqual(diff({ a: "1", b: "x", c: "y", d: "z" }, { a: "1", b: "x!", c: "new", e: "" }), { added: ["e"], appended: ["b"], changed: ["c"], removed: ["d"] });
  assert.equal(same({ a: "1" }, { a: "1" }), true);
  for (const other of [{}, { a: "12" }, { a: "2" }, { a: "1", b: "" }] as Record<string, string>[]) assert.equal(same({ a: "1" }, other), false);
});

test("answers lose folders, hashes and times, and keep everything else", () => {
  const dir = mkdtempSync(join(sandbox(), "p-")), say = (text: string, isError = false) => plain({ content: [{ type: "text", text }], isError }, dir);
  assert.equal(say(`wrote ${join(dir, "a.txt")}`).startsWith("wrote <dir>"), true);
  assert.equal(say(`hash ${"a1".repeat(20)} at 2026-12-28T10:00:00Z`), "hash <hash> at <time>");
  assert.equal(say("rename to .mcp-56f02ff74a54383e.moving"), "rename to .mcp-<hash>.moving");
  assert.equal(say("quantity 12, reservation r1"), "quantity 12, reservation r1");
  assert.equal(say("no", true), "ERROR no");
  rmSync(dir, { recursive: true });
});

test("two errors agree in any words, and an error never agrees with a success", () => {
  assert.deepEqual([agrees("ERROR a", "ERROR b"), agrees("a", "a"), agrees("a", "b"), agrees("ERROR a", "a")], [true, true, false, false]);
});

test("the counterparty reacts once, skips what was withdrawn before it looked, and never takes a reaction back", () => {
  const dir = mkdtempSync(join(sandbox(), "c-")), file = join(dir, "n.jsonl"), c = new Counterparty(file), n = (kind: string, id: string) => JSON.stringify({ kind, id, order: "O" }) + "\n";
  c.look(); assert.deepEqual(c.reactions, []);
  writeFileSync(file, n("shipped", "s1") + n("shipped", "s2") + n("recalled", "s2")); c.look(); c.look();
  assert.deepEqual(c.reactions, ["s1"]);
  writeFileSync(file, n("shipped", "s1") + n("shipped", "s2") + n("recalled", "s2") + n("recalled", "s1")); c.look();
  assert.deepEqual(c.reactions, ["s1"]);
  rmSync(dir, { recursive: true });
});
