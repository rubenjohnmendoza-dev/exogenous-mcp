/** The servers, the faults, the other agent and the people outside. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readNotices } from "../mocks/counterparty.ts";
import { prepareGit, type Context, type Step } from "../plan/adapters.ts";
import { Crash, type Kind, type Wire } from "../plan/mediator.ts";
import { same, type State } from "../probe/oracle.ts";
import { MOCKS, OFFICIAL, type Call, type ServerSpec } from "../probe/specs.ts";
import { FaultyTransport } from "../probe/transport.ts";
import type { Fault, Scenario } from "./scenarios.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const HOUR = 3_600_000, GIVE_UP_MS = 100;
interface Open { client: Client; wire: FaultyTransport }
const specOf = (id: string): ServerSpec => [...OFFICIAL, ...MOCKS].find((s) => s.id === id)!;
async function open(spec: ServerSpec, dir: string): Promise<Open> {
  const wire = new FaultyTransport({ ...spec.start(dir), stderr: "ignore" }), client = new Client({ name: "mediator", version: "1" });
  client.onerror = () => {};
  await client.connect(wire);
  return { client, wire };
}
async function tool(o: Open, c: Call): Promise<CallToolResult> {
  try { return (await o.client.callTool({ name: c.name, arguments: c.args }, undefined, { timeout: HOUR })) as CallToolResult; } catch (e) { return { isError: true, content: [{ type: "text", text: (e as Error).message }] }; }
}

export class World implements Wire {
  readonly context: Context;
  readonly reacted = new Set<string>();
  /** What the other agent was told, and what we were told, about the call that collided. */
  collision: { step: Step; mine: boolean; theirs: boolean } | undefined;
  /** Set by the runner: the agent sends a step again. */
  repeat: (step: string) => Promise<unknown> = async () => {};
  injected: string[] = [];
  private readonly root: string; private readonly scenario: Scenario; private readonly used = new Set<Fault>();
  private readonly main = new Map<string, Open>(); private readonly second = new Map<string, Open>();
  private stale: { step: string; answer: CallToolResult; until: number } | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(root: string, scenario: Scenario) { this.root = root; this.scenario = scenario; this.context = { dir: (s) => this.dir(s), answers: {} }; }
  private dir(server: string): string { return join(this.root, server.replaceAll("/", "-")); }

  static async open(root: string, scenario: Scenario): Promise<World> {
    const w = new World(root, scenario);
    await Promise.all([...new Set(scenario.steps.map((s) => s.server))].map(async (id) => {
      const spec = specOf(id), dir = w.dir(id);
      mkdirSync(dir, { recursive: true }); spec.seed(dir);
      if (id === "git") prepareGit(dir);
      const o = await open(spec, dir);
      w.main.set(id, o);
      if (id === "memory") await tool(o, { name: "create_entities", args: { entities: [{ name: "Order 1", entityType: "order", observations: ["new"] }] } });
      if (scenario.faults.some((f) => f.kind === "conflicting call" && scenario.steps.find((s) => s.id === f.step)!.server === id)) w.second.set(id, await open(spec, dir));
    }));
    return w;
  }
  async close(): Promise<void> { for (const o of [...this.main.values(), ...this.second.values()]) await o.client.close().catch(() => {}); rmSync(this.root, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 }); }

  look(server: string): Promise<State> { return Promise.resolve(specOf(server).oracle(this.dir(server), this.main.get(server)!.client)); }
  async settled(server: string): Promise<State> { for (let last = await this.look(server); ; ) { await sleep(40); const now = await this.look(server); if (same(last, now)) return now; last = now; } }
  use(step: Step, c: Call): Promise<CallToolResult> { return tool(this.main.get(step.server)!, c); }

  /** People outside look around. A reaction is never taken back. */
  async glance(): Promise<void> {
    for (const s of this.scenario.steps) {
      if (s.private || this.reacted.has(s.id)) continue;
      const file = specOf(s.server).notices;
      if (file) { const all = readNotices(join(this.dir(s.server), file)); if (s.heardOf && all.some((n) => n.kind === "shipped" && n.order === s.heardOf && !all.some((r) => r.kind === "recalled" && r.id === n.id))) this.reacted.add(s.id); }
      else if (s.count(await this.look(s.server)) > 0) this.reacted.add(s.id);
    }
  }
  private take(step: Step, ...kinds: Fault["kind"][]): Fault | undefined {
    const f = this.scenario.faults.find((x) => !this.used.has(x) && kinds.includes(x.kind) && "step" in x && x.step === step.id);
    if (f) { this.used.add(f); this.injected.push(`${f.kind} (${step.id})`); }
    return f;
  }

  async send(step: Step, kind: Kind, call: Call, exclusive: boolean): Promise<CallToolResult | undefined> {
    const judge = (r: CallToolResult): CallToolResult => (step.failed?.(r) ? { ...r, isError: true } : r), o = this.main.get(step.server)!;
    if (kind === "look" && this.stale?.step === step.id && Date.now() < this.stale.until) return this.stale.answer;
    if (kind === "look" || kind === "save") return judge(await tool(o, call));
    const r = await this.act(step, kind, call, exclusive, o, judge);
    if (this.scenario.faults.some((f) => f.kind === "outsiders react at once")) await this.glance();
    return r;
  }
  private async act(step: Step, kind: Kind, call: Call, exclusive: boolean, o: Open, judge: (r: CallToolResult) => CallToolResult): Promise<CallToolResult | undefined> {
    const f = kind === "undo" ? this.take(step, "undo fails", "undo answer lost") : this.take(step, "answer lost", "request lost", "crash after the effect", "agent repeats at once", "conflicting call", "delivered twice to the server", "late commit");
    const old = this.scenario.faults.find((x) => x.kind === "stale read" && x.step === step.id && !this.used.has(x)) as Extract<Fault, { kind: "stale read" }> | undefined;
    if (kind === "step" && old && step.look) { this.used.add(old); this.injected.push(`stale read (${step.id})`); this.stale = { step: step.id, answer: await tool(o, step.look.call(this.context)), until: Infinity }; }
    const fresh = () => { if (old && this.stale) this.stale.until = Date.now() + old.ms; };
    switch (f?.kind) {
      case "request lost": await sleep(GIVE_UP_MS); return undefined;
      case "undo fails": return { isError: true, content: [{ type: "text", text: "TEMPORARILY_UNAVAILABLE" }] };
      case "answer lost": case "undo answer lost": {
        o.wire.next = "lose-answer"; void tool(o, call);
        for (let i = 0; i < 500 && !o.wire.lostAnswer; i++) await sleep(20);
        await this.settled(step.server); fresh(); await sleep(GIVE_UP_MS);
        return undefined;
      }
      case "late commit": void tool(o, call); await sleep(GIVE_UP_MS); return undefined;
      case "crash after the effect": await tool(o, call); throw new Crash();
      case "delivered twice to the server": {
        o.wire.next = "deliver-twice";
        const r = await tool(o, call), id = o.wire.lastId!;
        for (let i = 0; i < 100 && (o.wire.answers.get(id) ?? 0) < 2; i++) await sleep(20);
        return judge(r);
      }
      case "agent repeats at once": { const r = judge(await tool(o, call)); await this.repeat(step.id); return r; }
      case "conflicting call": {
        const theirs = step.rival!.call(this.context);
        // One at a time: the other agent's call has to wait in the same line. Otherwise it goes out through a server of its own.
        const [a, b] = exclusive ? [await tool(o, call), await tool(o, theirs)] : await Promise.all([tool(o, call), tool(this.second.get(step.server)!, theirs)]);
        this.collision = { step, mine: !a.isError, theirs: !b.isError };
        return judge(a);
      }
      default: return judge(await tool(o, call));
    }
  }
}
