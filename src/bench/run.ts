/** node src/bench/run.ts dev|heldout   Runs every scenario on every arm, three times. Writes data/bench-<set>.jsonl and data/traces-<set>.jsonl.
 *  Refuses to run a held-out set twice. */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARMS, planFor, type Arm, type Hints } from "../plan/arms.ts";
import { hintsFrom, capsFrom, type CapsTable } from "../plan/caps.ts";
import { Crash, Mediator, type Event, type Outcome } from "../plan/mediator.ts";
import { strict } from "../plan/model.ts";
import { sandbox } from "../probe/harness.ts";
import { same } from "../probe/oracle.ts";
import { load } from "../probe/report.ts";
import { grade, type Grade } from "./grade.ts";
import * as sets from "./scenarios.ts";
import type { Scenario } from "./scenarios.ts";
import { World } from "./world.ts";

export const TRIALS = 3;
export interface Result extends Grade { scenario: string; arm: Arm; trial: number; expected: string; status: Outcome["status"]; why: string; faults: string[]; counts: Record<string, number>; reacted: string[]; approvalsAsked: number; repair: string; ms: number }
export interface Trace extends Event { arm: Arm; scenario: string; trial: number; repair_applied: string[]; faults_so_far: string[] }

export async function runOne(s: Scenario, arm: Arm, trial: number, table: CapsTable, hints: Hints): Promise<{ result: Result; traces: Trace[] }> {
  const root = mkdtempSync(join(sandbox(), "b-")), world = await World.open(root, s), traces: Trace[] = [];
  try {
    const { plan, repair } = planFor(arm, s.steps, table, hints), id = `${s.id}-${arm}-${trial}`, applied = repair?.applied.map((a) => `${a.operator} (${a.step})`) ?? [];
    const before = new Map<string, Awaited<ReturnType<World["settled"]>>>();
    for (const x of new Set(s.steps.map((y) => y.server))) before.set(x, await world.settled(x));
    let asked = 0, mediator: Mediator | undefined, outcome: Outcome = { status: "refused to start", why: repair?.reason ?? "" };
    const t0 = performance.now();
    if (plan) for (let life = 0; ; life++) {
      world.context.answers = {};
      const m: Mediator = (mediator = new Mediator({ id, plan, steps: s.steps, wire: world, context: world.context, journal: join(root, "journal.jsonl"), person: () => { asked++; return s.personSays !== "no"; }, log: (e) => traces.push({ ...e, arm, scenario: s.id, trial, repair_applied: applied, faults_so_far: [...world.injected] }) }));
      world.repeat = (step) => m.repeat(step);
      try { outcome = await m.run(); break; } catch (e) { if (!(e instanceof Crash) || life > 2) throw e; }
    }
    const ms = performance.now() - t0;
    if (s.faults.some((f) => f.kind === "late commit" || f.kind === "answer lost")) await new Promise((r) => setTimeout(r, 400));
    const servers = [...new Set(s.steps.map((x) => x.server))], states = new Map<string, Awaited<ReturnType<World["settled"]>>>();
    for (const x of servers) states.set(x, await world.settled(x));
    const counts = Object.fromEntries(s.steps.map((x) => [x.id, x.count(states.get(x.server)!)]));
    await world.glance();
    let repeatDidHarm = false;
    for (const f of s.faults) if (f.kind === "agent repeats late" && mediator) {
      const step = s.steps.find((x) => x.id === f.step)!;
      await step.meanwhile!(world.context, (c) => world.use(step, c));
      const then = await world.settled(step.server);
      world.injected.push(`${f.kind} (${f.step})`);
      await mediator.repeat(f.step);
      repeatDidHarm ||= !same(then, await world.settled(step.server));
    }
    const c = world.collision, collisionWrong = c ? !c.step.rival!.right(states.get(c.step.server)!, c.mine, c.theirs) : false;
    const needsPerson = (plan?.steps ?? []).filter((x) => strict(x.caps)).map((x) => x.id);
    const g = grade({ steps: s.steps, expected: s.expected, outcome, counts, reacted: [...world.reacted], approved: mediator?.approvedSteps() ?? [], strict: needsPerson, repeatDidHarm, collisionWrong, asBefore: servers.every((x) => same(before.get(x)!, states.get(x)!)) });
    return { result: { scenario: s.id, arm, trial, expected: s.expected, status: outcome.status, why: outcome.why, ...g, faults: world.injected, counts, reacted: [...world.reacted], approvalsAsked: asked, repair: repair?.status ?? "", ms: Math.round(ms * 10) / 10 }, traces };
  } finally { await world.close(); }
}

export async function runSet(list: Scenario[], trials: number, lanes = 8, arms: readonly Arm[] = ARMS, rows = load()): Promise<{ results: Result[]; traces: Trace[] }> {
  const table = capsFrom(rows), hints = hintsFrom(rows), jobs = list.flatMap((s) => arms.flatMap((arm) => Array.from({ length: trials }, (_, t) => ({ s, arm, t: t + 1 })))), queue = [...jobs.entries()], done: Awaited<ReturnType<typeof runOne>>[] = [];
  await Promise.all(Array.from({ length: lanes }, async () => { for (let q = queue.shift(); q; q = queue.shift()) done[q[0]] = await runOne(q[1].s, q[1].arm, q[1].t, table, hints); }));
  return { results: done.map((d) => d.result), traces: done.flatMap((d) => d.traces) };
}

if (import.meta.main) {
  const name = process.argv[2] as keyof typeof sets, list = sets[name] as Scenario[] | undefined;
  if (!list) throw new Error(`Usage: node src/bench/run.ts ${Object.keys(sets).join("|")}`);
  const out = `data/bench-${name}.jsonl`;
  if (name !== "dev" && existsSync(out)) throw new Error("This held-out set has been run. A changed system needs new scenarios.");
  const t0 = Date.now(), { results, traces } = await runSet(list, TRIALS);
  rmSync(sandbox(), { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });
  writeFileSync(out, results.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(`data/traces-${name}.jsonl`, traces.map((r) => JSON.stringify(r)).join("\n") + "\n");
  console.log(`${results.length} runs in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (name === "dev") for (const s of list) console.log(s.id, ARMS.map((a) => { const r = results.filter((x) => x.scenario === s.id && x.arm === a), x = r[0]!; const bad = (["duplicates", "lost", "phantom", "leftover", "unapproved", "wrongRace", "notRestored", "falseBlock"] as const).filter((k) => r.some((y) => y[k])).map((k) => `${k}:${r.map((y) => y[k]).join("")}`); return `${a}=${x.status}${bad.length ? ` [${bad.join(" ")}]` : ""}`; }).join(" | "));
}
