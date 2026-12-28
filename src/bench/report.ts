/** node src/bench/report.ts [--check]   Fills the tables in docs/phase-c-results.md, README.md and the case study from the raw results. */
import { readFileSync, writeFileSync } from "node:fs";
import { ARMS, type Arm } from "../plan/arms.ts";
import { OPERATORS } from "../plan/repair.ts";
import type { Result } from "./run.ts";
import * as sets from "./scenarios.ts";

const lf = (f: string) => readFileSync(f, "utf8").replaceAll("\r\n", "\n"), json = <T>(f: string) => JSON.parse(lf(f)) as T;
export const results = (set: string): Result[] => lf(`data/bench-${set}.jsonl`).trim().split("\n").map((l) => JSON.parse(l) as Result);
const md = (head: string[], rows: unknown[][]) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map((c) => String(c).replaceAll("|", "\\|")).join(" | ")} |`).join("\n");
export const NAMES: Record<Arm, string> = { naive: "Naive retry", annotations: "Annotations", contracts: "Contracts", repaired: "**Repaired**" };
const SETS = { dev: "Development", heldout: "Held out", heldout2: "Held out, second set" } as const;
type SetName = keyof typeof SETS;
export function wilson(k: number, n: number): [number, number] {
  const z = 1.959964, p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}
const MEASURES: [string, keyof Result][] = [["Duplicate effects", "duplicates"], ["Lost effects", "lost"], ["Phantom compensation", "phantom"], ["Left behind", "leftover"], ["Without approval", "unapproved"], ["Wrong race results", "wrongRace"], ["Not restored", "notRestored"], ["False blocks", "falseBlock"], ["Unknown outcomes", "unknown"]];
interface Repair { scenario: string; set: SetName; status: string; order: string[]; steps: string[]; applied: { operator: keyof typeof OPERATORS; step: string; because: string; trace: string[] }[]; reason: string | null; variantsTried: number | null; checks: number }
interface Tlc { id: string; safe: boolean; distinct: number; agrees: boolean; seconds: number }

const total = (r: Result[], k: keyof Result) => (r.some((x) => x[k] === undefined) ? "not measured" : r.reduce((n, x) => n + Number(x[k]), 0));
/** Scenarios without any harm in all three runs. The three runs of a scenario are much alike, so scenarios are the unit. */
const harmless = (set: SetName, arm: Arm) => { const r = results(set).filter((x) => x.arm === arm), ids = [...new Set(r.map((x) => x.scenario))]; return { n: ids.length, k: ids.filter((i) => r.filter((x) => x.scenario === i).every((x) => x.right)).length }; };

export function summary(set: SetName): string {
  const all = results(set);
  return md(["", ...ARMS.map((a) => NAMES[a])], [
    ["Scenarios without harm (95% interval)", ...ARMS.map((a) => { const { k, n } = harmless(set, a), [lo, hi] = wilson(k, n); return `${k} of ${n} (${Math.round(lo * 100)}–${Math.round(hi * 100)}%)`; })],
    ["Runs", ...ARMS.map((a) => all.filter((r) => r.arm === a).length)],
    ...MEASURES.map(([name, k]) => [name, ...ARMS.map((a) => total(all.filter((r) => r.arm === a), k))]),
    ["Approvals asked", ...ARMS.map((a) => total(all.filter((r) => r.arm === a), "approvalsAsked"))],
  ]);
}
function details(set: SetName): string {
  const all = results(set), short: Partial<Record<keyof Result, string>> = { duplicates: "duplicate", lost: "lost", phantom: "phantom", leftover: "left behind", unapproved: "no approval", wrongRace: "wrong race", notRestored: "not restored", falseBlock: "false block" };
  return md(["", "What happens", "Should end", ...ARMS.map((a) => NAMES[a])], sets[set].map((s) => [s.id, s.about, s.expected === "complete" ? "completed" : "undone", ...ARMS.map((a) => {
    const r = all.filter((x) => x.scenario === s.id && x.arm === a), bad = (Object.keys(short) as (keyof Result)[]).filter((k) => r.some((x) => Number(x[k] ?? 0) > 0)).map((k) => { const n = r.filter((x) => Number(x[k]) > 0).length; return short[k]! + (n < r.length ? ` (${n} of ${r.length})` : ""); });
    return [...new Set(r.map((x) => x.status))].join(" or ") + (bad.length ? `: **${bad.join(", ")}**` : "");
  })]));
}

export function tables(): Record<string, string> {
  const repairs = json<Repair[]>("data/repairs.json"), tlc = json<Tlc[]>("data/plans-tlc.json"), lat = json<{ runs: number; ms: Record<string, Record<Arm, { p50: number; p95: number }>> }>("data/latency.json");
  const names = Object.keys(SETS) as SetName[], used = (o: string, set?: SetName) => repairs.filter((r) => (!set || r.set === set) && r.applied.some((a) => a.operator === o)).length, example = repairs.find((r) => r.scenario === "h20")!;
  const of = (set: SetName) => repairs.filter((r) => r.set === set), safeName = (id: string) => sets.dev.concat(sets.heldout, sets.heldout2).find((s) => s.id === id)!;
  return {
    summary_heldout: summary("heldout"), summary_heldout2: summary("heldout2"), summary_dev: summary("dev"),
    details_dev: details("dev"), details_heldout: details("heldout"), details_heldout2: details("heldout2"),
    repairs: md(["Set", "Workflows", "Unsafe as given", "Repaired", "No safe plan", "Checks per repair, mean"], names.map((n) => [SETS[n], of(n).length, of(n).filter((r) => r.status !== "safe as given").length, of(n).filter((r) => r.status === "repaired").length, of(n).filter((r) => r.status === "no safe plan").length, (of(n).reduce((x, r) => x + r.checks, 0) / of(n).length).toFixed(1)])),
    operators: md(["Operator", "What it does", "Used in"], (Object.keys(OPERATORS) as (keyof typeof OPERATORS)[]).map((o) => [`\`${o}\``, OPERATORS[o], `${used(o)} of ${repairs.length} plans`])),
    nosafe: md(["Workflow", "Steps", "Why", "Variants tried"], repairs.filter((r) => r.status === "no safe plan").map((r) => [`${r.scenario}: ${safeName(r.scenario).about}`, r.steps.map((s) => s.split(": ")[0]).join(", "), r.reason, r.variantsTried])),
    tlc: md(["Plans checked by TLC", "Same verdict, same state count or trace length", "Safe", "Unsafe", "Distinct states", "Longest run"], [[tlc.length, tlc.filter((t) => t.agrees).length, tlc.filter((t) => t.safe).length, tlc.filter((t) => !t.safe).length, tlc.reduce((n, t) => n + t.distinct, 0).toLocaleString("en"), `${Math.max(...tlc.map((t) => t.seconds)).toFixed(1)} s`]]),
    example: md(["", "Broken invariant", "Counterexample", "Operator"], example.applied.map((a, i) => [i + 1, `\`${a.because}\``, a.trace.join(" → "), `\`${a.operator}\` on ${a.step}`])) + `\n\nFinal order: ${example.order.join(", then ")}.`,
    latency: md(["Workflow", ...ARMS.map((a) => `${NAMES[a]}, median / 95th percentile`)], Object.entries(lat.ms).map(([s, a]) => [`${s}: ${safeName(s).steps.map((x) => x.id).join(", ")}`, ...ARMS.map((arm) => `${a[arm].p50.toFixed(0)} / ${a[arm].p95.toFixed(0)} ms`)])),
  };
}
export function fill(doc: string, t: Record<string, string>): string {
  for (const m of doc.matchAll(/<!-- (\w+) -->/g)) if (!(m[1]! in t)) throw new Error(`There is no table ${m[1]}`);
  return Object.entries(t).reduce((d, [k, v]) => d.replace(new RegExp(`(<!-- ${k} -->)\\n[^]*?(<!-- /${k} -->)`), (_, a, b) => `${a}\n${v}\n${b}`), doc);
}
export const DOCS = ["docs/phase-c-results.md", "README.md", "case-studies/05-exogenous-safe-mcp.md"];
if (import.meta.main) {
  const check = process.argv.includes("--check"), t = tables();
  for (const d of DOCS) { const now = lf(d), next = fill(now, t); if (!check) writeFileSync(d, next); else if (now !== next) { console.error(`${d} doesn't match the raw results`); process.exitCode = 1; } }
  if (check && !process.exitCode) console.log("everything matches the raw results");
}
