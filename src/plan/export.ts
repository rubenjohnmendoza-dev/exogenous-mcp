/** node src/plan/export.ts   Repairs the plan of every scenario and writes data/plans.json for TLC, and data/repairs.json. */
import { writeFileSync } from "node:fs";
import * as sets from "../bench/scenarios.ts";
import { load } from "../probe/report.ts";
import { taskOf } from "./arms.ts";
import { capsFrom } from "./caps.ts";
import { check, type PlanModel, type Verdict } from "./model.ts";
import { bare, repair } from "./repair.ts";

export const forTlc = (id: string, p: PlanModel, v: Verdict) => ({ id, budget: p.budget, cap: p.cap, safe: v.safe, states: v.states, depth: v.depth, invariant: v.violation?.invariant ?? null, steps: p.steps.map(({ caps, guards: { undo, ...g } }) => ({ ...caps, ...g, undoIt: undo })) });
export function plans(names: (keyof typeof sets)[] = Object.keys(sets) as (keyof typeof sets)[]) {
  const table = capsFrom(load()), tlc: ReturnType<typeof forTlc>[] = [], repairs: object[] = [];
  for (const name of names) for (const s of sets[name]) {
    const task = taskOf(s.steps, table), r = repair(task), start: PlanModel = { budget: task.budget, cap: false, steps: task.steps.map((x) => ({ id: x.id, caps: x.caps, guards: bare() })) };
    tlc.push(forTlc(`${s.id} as given`, start, check(start)), forTlc(`${s.id} ${r.status === "no safe plan" ? "last attempt" : "repaired"}`, r.plan, r.verdict));
    repairs.push({ scenario: s.id, set: name, steps: s.steps.map((x) => `${x.id}: ${x.server} ${x.tool}`), status: r.status, order: r.plan.steps.map((x) => x.id), applied: r.applied.map((a) => ({ operator: a.operator, step: a.step, because: a.because, trace: a.trace })), dropped: r.dropped, reason: r.reason ?? null, variantsTried: r.tried ?? null, checks: r.rounds, states: r.verdict.states });
  }
  return { tlc, repairs };
}
if (import.meta.main) {
  const { tlc, repairs } = plans();
  writeFileSync("data/plans.json", JSON.stringify(tlc, null, 1) + "\n"); writeFileSync("data/repairs.json", JSON.stringify(repairs, null, 1) + "\n");
  console.log(`${repairs.length} plans repaired or refused, ${tlc.length} plans for TLC`);
}
