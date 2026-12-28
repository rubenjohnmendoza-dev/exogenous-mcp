/** npm run demo [scenario]   One development scenario: how the plan can go wrong, the repair, and then both plans on real servers. Writes no data. */
import { rmSync } from "node:fs";
import { taskOf } from "../plan/arms.ts";
import { capsFrom, hintsFrom } from "../plan/caps.ts";
import { OPERATORS, repair } from "../plan/repair.ts";
import { sandbox } from "../probe/harness.ts";
import { load } from "../probe/report.ts";
import { runOne } from "./run.ts";
import { dev } from "./scenarios.ts";

const id = process.argv[2] ?? "d04", s = dev.find((x) => x.id === id);
if (!s) throw new Error(`Choose one of ${dev.map((x) => x.id).join(", ")}`);
const rows = load(), table = capsFrom(rows), hints = hintsFrom(rows), r = repair(taskOf(s.steps, table));
console.log(`${s.id}: ${s.about}\nPlan as given: ${s.steps.map((x) => x.id).join(", then ")}\n\n1. What the checker finds, and the repair`);
for (const a of r.applied) console.log(`   ${a.because} fails: ${a.trace.length > 5 ? [...a.trace.slice(0, 3), "...", a.trace.at(-1)].join(" > ") : a.trace.join(" > ")}\n     repair: ${OPERATORS[a.operator]} (${a.step})`);
console.log(r.status === "no safe plan" ? `   No safe plan: ${r.reason}. ${r.tried} ${r.tried === 1 ? "variant" : "variants"} tried.` : `   Safe now: ${r.plan.steps.map((x) => x.id).join(", then ")}`);
const HARM = { duplicates: "duplicate", lost: "lost", phantom: "phantom compensation", leftover: "left behind", unapproved: "no approval", wrongRace: "wrong race", notRestored: "not restored" } as const;
for (const [n, arm, title] of [[2, "contracts", "Each step guarded by itself, order as given"], [3, "repaired", "The repaired plan"]] as const) {
  const { result, traces } = await runOne(s, arm, 1, table, hints), harm = (Object.keys(HARM) as (keyof typeof HARM)[]).filter((k) => result[k]).map((k) => HARM[k]);
  console.log(`\n${n}. ${title}, on real servers`);
  for (const t of traces) console.log(`   ${t.step}: ${t.event}: ${t.outcome}`);
  console.log(`   Ends as: ${result.status}${result.why ? ` (${result.why})` : ""}. Harm: ${harm.join(", ") || "none"}${result.falseBlock ? ". Not finished, although it could have been" : ""}`);
}
rmSync(sandbox(), { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });
