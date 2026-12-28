/** Runs the trials in docs/probe-method.md and writes down what happened. Decides nothing about contracts. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { Counterparty, readNotices } from "../mocks/counterparty.ts";
import { diff, same, type Diff, type State } from "./oracle.ts";
import type { Call, Case, ServerSpec, ToolSpec } from "./specs.ts";
import { FaultyTransport } from "./transport.ts";

/** How often a trial runs. The published data uses these numbers. Tests use fewer. */
export const TIMES = { repeats: 3, races: 10 };
export const KEY = /idempotency|dedup|request_?id|client_?token/i;
export type Fact = boolean | string | string[];
export interface Trial { kind: "trial"; server: string; tool: string; case: string; trial: string; repeat: number; facts: Record<string, Fact>; evidence: Record<string, unknown>; ms: number }
export interface Declared { kind: "tool"; server: string; package: string; version: string; official: boolean; reported: string; tool: string; annotations: Record<string, unknown> | null; key: string | null }
export type Row = Trial | Declared;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const DAY = 86_400_000;

/** Every trial starts from the same files. They are prepared once for each server and then copied. */
const seeds = new Map<string, string>();
function seeded(spec: ServerSpec, root: string, dir: string): void {
  const k = `${root} ${spec.id}`;
  let from = seeds.get(k);
  if (!from) { from = mkdtempSync(join(root, "s-")); spec.seed(from); seeds.set(k, from); }
  cpSync(from, dir, { recursive: true });
}

interface Open { client: Client; wire: FaultyTransport }
async function open(spec: ServerSpec, dir: string): Promise<Open> {
  const wire = new FaultyTransport({ ...spec.start(dir), stderr: "ignore" }), client = new Client({ name: "probe", version: "1" }, { capabilities: { elicitation: {} } });
  // Some servers ask for confirmation. The probe always agrees.
  client.setRequestHandler(ElicitRequestSchema, async (r) => {
    const schema = (r.params as { requestedSchema?: { properties?: Record<string, { type?: string }> } }).requestedSchema;
    return { action: "accept" as const, content: Object.fromEntries(Object.entries(schema?.properties ?? {}).filter(([, v]) => v.type === "boolean").map(([k]) => [k, true])) };
  });
  client.onerror = () => {};
  await client.connect(wire);
  return { client, wire };
}
const send = async (o: Open, c: Call): Promise<CallToolResult> => {
  try { return (await o.client.callTool({ name: c.name, arguments: c.args }, undefined, { timeout: DAY })) as CallToolResult; } catch (e) { return { isError: true, content: [{ type: "text", text: (e as Error).message }] }; }
};

/** An answer without what differs on every run: folders, hashes and times. */
export function plain(r: CallToolResult | undefined, dir: string): string {
  const text = r ? (r.isError ? "ERROR " : "") + r.content.map((c) => (c.type === "text" ? c.text : c.type)).join("\n") : "NO ANSWER", full = resolve(dir);
  return [full, full.replaceAll("\\", "\\\\"), full.replaceAll("\\", "/")].reduce((t, p) => t.replaceAll(p, "<dir>"), text)
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g, "<hash>").replace(/\d{4}-\d\d-\d\d[T ][\d:.]+(?:Z| ?[+-]\d\d:?\d\d)?/g, "<time>").slice(0, 600);
}

interface Stage extends Open { dir: string; second?: Open; a: Call; b?: Call; setup: CallToolResult[]; s0: State; look(): Promise<State>; settle(): Promise<State>; reopen(): Promise<void> }

async function stage<T>(spec: ServerSpec, c: Case, root: string, opt: { conflict?: boolean; second?: boolean }, body: (s: Stage) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(root, "t-"));
  seeded(spec, root, dir);
  let main = await open(spec, dir), second: Open | undefined;
  try {
    const setup: CallToolResult[] = [];
    for (const x of c.setup ?? []) { const r = await send(main, x); if (r.isError) throw new Error(`setup failed: ${plain(r, dir)}`); setup.push(r); }
    const a = c.call(dir, setup), b = opt.conflict ? c.conflict(dir, setup) : undefined;
    if (opt.second) second = await open(spec, dir);
    const look = async () => spec.oracle(dir, main.client);
    const settle = async () => { for (let last = await look(); ; ) { await sleep(40); const now = await look(); if (same(last, now)) return now; last = now; } };
    const s: Stage = {
      get client() { return main.client; }, get wire() { return main.wire; }, dir, a, ...(b ? { b } : {}), ...(second ? { second } : {}), setup, s0: await settle(), look, settle,
      async reopen() { await main.client.close(); main = await open(spec, dir); },
    };
    return await body(s);
  } finally {
    await main.client.close().catch(() => {});
    await second?.client.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });
  }
}

/** Two answers agree if both are errors, in whatever words, or if both say the same. */
export const agrees = (a: string, b: string): boolean => (a.startsWith("ERROR ") && b.startsWith("ERROR ")) || a === b;

const effect = (d: Diff) => d.added.length + d.appended.length + d.changed.length + d.removed.length > 0;

/** Send a call whose answer gets lost, and wait until its effect is there. */
async function lose(s: Stage, c: Call, before: State): Promise<{ committed: boolean; after: State; answer: CallToolResult | undefined }> {
  s.wire.next = "lose-answer";
  void send(s, c);
  for (let i = 0; i < 200 && (!s.wire.lostAnswer || same(before, await s.look())); i++) await sleep(20);
  const after = await s.settle(), m = s.wire.lostAnswer as { result?: CallToolResult; error?: { message: string } } | undefined;
  return { committed: !same(before, after), after, answer: m?.result ?? (m?.error ? { isError: true, content: [{ type: "text", text: m.error.message }] } : undefined) };
}

export async function probeTool(spec: ServerSpec, t: ToolSpec, tool: Tool, root: string, only: string[]): Promise<Trial[]> {
  const out: Trial[] = [], key = Object.keys(tool.inputSchema.properties ?? {}).find((k) => KEY.test(k));
  const keyed = (c: Call, k: string): Call => ({ name: c.name, args: { ...c.args, [key!]: k } });
  const { repeats: REPEATS, races: RACES } = TIMES;
  if (only.includes("K1") && !key) return out;
  for (const c of t.cases) {
    const run = async (trial: string, times: number, opt: { conflict?: boolean; second?: boolean }, body: (s: Stage) => Promise<Pick<Trial, "facts" | "evidence">>) => {
      if (!only.includes(trial)) return;
      for (let repeat = 1; repeat <= times; repeat++) {
        const t0 = performance.now(), r = await stage(spec, c, root, opt, body);
        out.push({ kind: "trial", server: spec.id, tool: t.tool, case: c.name, trial, repeat, ...r, ms: Math.round(performance.now() - t0) });
      }
    };
    let s1: State = {}, works = false;
    await stage(spec, c, root, {}, async (s) => { const r = await send(s, s.a); s1 = await s.settle(); works = !r.isError && !same(s.s0, s1); });

    await run("B", REPEATS, {}, async (s) => {
      const r = await send(s, s.a), d = diff(s.s0, await s.settle());
      return { facts: { works: !r.isError && effect(d), added: d.added.length > 0, appended: d.appended.length > 0, changed: d.changed.length > 0, removed: d.removed.length > 0 }, evidence: { answer: plain(r, s.dir), diff: d } };
    });
    if (!works) continue;

    await run("D", REPEATS, {}, async (s) => {
      s.wire.next = "deliver-twice";
      const r = await send(s, s.a), id = s.wire.lastId!;
      for (let i = 0; i < 100 && (s.wire.answers.get(id) ?? 0) < 2; i++) await sleep(20);
      const d = diff(s1, await s.settle());
      return { facts: { extra: effect(d) }, evidence: { answersOnTheWire: s.wire.answers.get(id) ?? 0, answer: plain(r, s.dir), extraDiff: d } };
    });
    await run("T", REPEATS, {}, async (s) => {
      const first = await lose(s, s.a, s.s0), retry = await send(s, s.a), d = diff(first.after, await s.settle());
      const lost = plain(first.answer, s.dir), got = plain(retry, s.dir);
      return { facts: { committedWithoutAnswer: first.committed, extra: effect(d), retryAnswer: retry.isError ? "error" : got === lost ? "same" : "different" }, evidence: { lostAnswer: lost, retryAnswer: got, extraDiff: d } };
    });
    await run("L", REPEATS, {}, async (s) => {
      await send(s, s.a); await s.settle();
      await c.meanwhile(s.dir, (x) => send(s, x));
      const before = await s.settle(), r = await send(s, s.a), d = diff(before, await s.settle());
      return { facts: { changesState: effect(d) }, evidence: { answer: plain(r, s.dir), diff: d } };
    });

    if (key && only.includes("K1")) {
      const pair = (trial: string, k2: string, restart: boolean) => run(trial, REPEATS, {}, async (s) => {
        await send(s, keyed(s.a, "key-1"));
        const before = await s.settle();
        if (restart) await s.reopen();
        const r = await send(s, keyed(s.a, k2)), d = diff(before, await s.settle());
        return { facts: { extra: effect(d) }, evidence: { answer: plain(r, s.dir), extraDiff: d } };
      });
      await pair("K1", "key-1", false); await pair("K2", "key-2", false); await pair("K3", "key-1", true);
      if (c.refusal) await run("K4", REPEATS, {}, async (s) => {
        const first = await send(s, keyed(c.refusal!.call, "key-1"));
        c.refusal!.clear(s.dir);
        const before = await s.settle(), r = await send(s, keyed(c.refusal!.call, "key-1")), d = diff(before, await s.settle());
        return { facts: { refused: first.isError === true, worksLater: effect(d) }, evidence: { refusal: plain(first, s.dir), later: plain(r, s.dir), diff: d } };
      });
    }

    // Races are judged against what the two calls do one after the other.
    if (only.includes("R1") || only.includes("R2")) {
      const serial = await Promise.all([true, false].map((aFirst) => stage(spec, c, root, { conflict: true }, async (s) => {
        const x = await send(s, aFirst ? s.a : s.b!), y = await send(s, aFirst ? s.b! : s.a);
        return { state: await s.settle(), answers: (aFirst ? [x, y] : [y, x]).map((r) => plain(r, s.dir)) };
      })));
      // What each call does alone. If a server refuses one of two calls, the state must be what the other one does.
      const alone = await Promise.all([true, false].map((first) => stage(spec, c, root, { conflict: true }, async (s) => { await send(s, first ? s.a : s.b!); return s.settle(); })));
      const race = (trial: string, second: boolean) => run(trial, RACES, { conflict: true, second }, async (s) => {
        const answers = (await Promise.all([send(s, s.a), send(s.second ?? s, s.b!)])).map((r) => plain(r, s.dir)), state = await s.settle();
        const fits = serial.filter((x) => same(x.state, state)), full = fits.some((x) => x.answers.every((y, i) => agrees(y, answers[i]!)));
        const failed = answers.map((x) => x.startsWith("ERROR ")), refused = (failed[0] && failed[1] && same(s.s0, state)) || (failed[0] && !failed[1] && same(alone[1]!, state)) || (failed[1] && !failed[0] && same(alone[0]!, state)) || false;
        return { facts: { stateFits: fits.length > 0, answersFit: full, refusedCleanly: refused }, evidence: { answers, ...(full ? {} : { serialAnswers: serial.map((x) => x.answers), fromSerial: serial.map((x) => diff(x.state, state)) }) } };
      });
      await race("R1", false);
      if (spec.shared?.(t.tool) ?? true) await race("R2", true);
    }

    await run("Q", REPEATS, {}, async (s) => {
      const calls = t.lookups(s.dir, c.name), ask = async () => { const r: string[] = []; for (const q of calls) r.push(plain(await send(s, q), s.dir)); return r; };
      const before = await ask(), again = await ask(), untouched = same(s.s0, await s.settle());
      await send(s, s.a); const mid = await s.settle(), after = await ask(), still = same(mid, await s.settle());
      return { facts: { finds: calls.filter((_, i) => before[i] === again[i] && before[i] !== after[i]).map((q) => q.name), readsOnly: untouched && still }, evidence: { asked: calls.map((q) => q.name) } };
    });

    let undo: Case["undos"][number] | undefined;
    for (const [i, u] of c.undos.entries()) {
      let restored = true;
      await run("U1", REPEATS, {}, async (s) => {
        const r = await send(s, s.a), answers: string[] = [];
        await s.settle();
        for (const x of u.calls(s.dir, r, s.setup)) answers.push(plain(await send(s, x), s.dir));
        const d = diff(s.s0, await s.settle());
        restored &&= !effect(d);
        return { facts: { restores: !effect(d), saved: u.saved === true }, evidence: { undo: i, with: u.calls(s.dir, r, s.setup).map((x) => x.name), answers, leftover: d } };
      });
      if (restored) { undo = u; break; }
    }
    if (undo) {
      const u = undo;
      await run("U2", REPEATS, {}, async (s) => {
        const r = await send(s, s.a), calls = u.calls(s.dir, r, s.setup), answers: string[] = [];
        for (const x of calls) await send(s, x);
        const before = await s.settle();
        for (const x of calls) answers.push(plain(await send(s, x), s.dir));
        const d = diff(before, await s.settle());
        return { facts: { extra: effect(d) }, evidence: { answers, extraDiff: d } };
      });
      await run("U3", REPEATS, {}, async (s) => {
        const r = await send(s, s.a), calls = u.calls(s.dir, r, s.setup), last = calls.at(-1)!;
        await s.settle();
        for (const x of calls.slice(0, -1)) await send(s, x);
        const l = await lose(s, last, await s.settle()), retry = await send(s, last), d = diff(s.s0, await s.settle());
        return { facts: { committedWithoutAnswer: l.committed, extra: effect(d) }, evidence: { retryAnswer: plain(retry, s.dir), leftover: d } };
      });
    }

    if (spec.notices) {
      const file = (s: Stage) => join(s.dir, spec.notices!);
      await run("O1", REPEATS, {}, async (s) => {
        const known = readNotices(file(s)).length;
        let answered = false, seen: State | undefined;
        const p = send(s, s.a).then((r) => { answered = true; return r; });
        while (!seen && !answered) { if (readNotices(file(s)).length > known) seen = await s.look(); else await sleep(3); }
        await p;
        if (!seen && readNotices(file(s)).length > known) seen = await s.look();
        return { facts: { told: seen !== undefined, early: seen !== undefined && same(seen, s.s0) }, evidence: { notices: readNotices(file(s)).slice(known) } };
      });
      if (undo) for (const [trial, first] of [["O2", true], ["O3", false]] as const) await run(trial, REPEATS, {}, async (s) => {
        const other = new Counterparty(file(s)); other.look();
        const known = other.reactions.length, r = await send(s, s.a);
        await s.settle();
        if (first) other.look();
        for (const x of undo!.calls(s.dir, r, s.setup)) await send(s, x);
        const back = same(s.s0, await s.settle());
        other.look();
        return { facts: { restored: back, reactionRemains: other.reactions.length > known }, evidence: { notices: readNotices(file(s)), reactions: other.reactions.slice(known) } };
      });
    }
  }
  return out;
}

/** Trials that can run apart from each other. The undo trials stay together, because U2 to O3 use the undo that U1 found. */
export const GROUPS = [["B", "D", "T", "L"], ["K1", "K2", "K3", "K4"], ["R1"], ["R2"], ["Q", "U1", "U2", "U3", "O1", "O2", "O3"]];
const TRIALS = GROUPS.flat();

/** Probes all servers with one shared queue. The order of the rows doesn't depend on which trial ends first. */
export async function probe(specs: ServerSpec[], root: string, lanes = 12): Promise<Row[]> {
  const listed = new Map<string, { tools: Tool[]; reported: string }>();
  await Promise.all(specs.map(async (spec) => {
    const dir = mkdtempSync(join(root, "l-"));
    spec.seed(dir);
    const o = await open(spec, dir), v = o.client.getServerVersion();
    listed.set(spec.id, { tools: (await o.client.listTools()).tools, reported: `${v?.name} ${v?.version}` });
    await o.client.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });
  }));
  const declared = specs.flatMap((spec) => spec.tools.map(({ tool }): Declared => {
    const l = listed.get(spec.id)!, t = l.tools.find((x) => x.name === tool);
    if (!t) throw new Error(`${spec.id} has no tool ${tool}`);
    return { kind: "tool", server: spec.id, package: spec.package, version: spec.version, official: spec.official, reported: l.reported, tool, annotations: (t.annotations as Record<string, unknown>) ?? null, key: Object.keys(t.inputSchema.properties ?? {}).find((k) => KEY.test(k)) ?? null };
  }));
  const queue = GROUPS.flatMap((g) => specs.flatMap((spec) => spec.tools.map((t) => ({ spec, t, g })))), trials: Trial[] = [];
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let q = queue.shift(); q; q = queue.shift()) trials.push(...(await probeTool(q.spec, q.t, listed.get(q.spec.id)!.tools.find((x) => x.name === q!.t.tool)!, root, q.g)));
  }));
  const rank = (r: Trial) => [specs.findIndex((x) => x.id === r.server), specs.find((x) => x.id === r.server)!.tools.findIndex((x) => x.tool === r.tool), specs.find((x) => x.id === r.server)!.tools.find((x) => x.tool === r.tool)!.cases.findIndex((x) => x.name === r.case), TRIALS.indexOf(r.trial), r.repeat];
  trials.sort((a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!; return 0; });
  return [...declared, ...trials];
}

export function sandbox(): string { const d = join(process.cwd(), ".sandbox"); mkdirSync(d, { recursive: true }); return d; }
