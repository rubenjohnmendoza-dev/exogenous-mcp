/** Turns recorded facts into contracts by the rules in docs/probe-method.md. Pure functions: same rows in, same contract out. */
import type { Declared, Fact, Row, Trial } from "./harness.ts";

export type Value = boolean | string;
export interface Contract {
  server: string; tool: string; official: boolean; probed: boolean; key_parameter: string | null;
  accepts_idempotency_key: Value; has_outcome_lookup: Value; has_compensation_or_undo: Value;
  duplicate_effect_on_retry_without_key: Value; duplicate_effect_on_retry_with_key: Value;
  late_duplicate_changes_state: Value; key_survives_restart: Value; remembers_refusals: Value;
  serializable_under_concurrency: Value; serializable_across_processes: Value; undo_repeat_safe: Value;
  externally_observable_before_commit: Value; compensation_recall_safe: Value; retry_answer: Value;
}
export interface Mismatch { server: string; tool: string; official: boolean; hint: string; declared: boolean; observed: string; kind: "contradicted" | "safer than declared"; case: string; evidence: string }
export interface ForReview { rule: number; server: string; tool: string; official: boolean; why: string }

/** All repeats must agree, or the answer is "varies". */
function agree(rows: Trial[], fact: string): Fact | "varies" | undefined {
  const v = new Set(rows.map((r) => JSON.stringify(r.facts[fact])));
  return v.size === 0 ? undefined : v.size === 1 ? (rows[0]!.facts[fact] as Fact) : "varies";
}
const no = (v: Value): Value => (typeof v === "boolean" ? !v : v);

export function inferTool(tool: Declared, all: Trial[]): Contract {
  const cases = [...new Set(all.map((r) => r.case))], of = (trial: string, c?: string) => all.filter((r) => r.trial === trial && (c === undefined || r.case === c));
  /** The worst case decides. */
  const any = (trial: string, fact: string): Value | undefined => {
    const v = cases.map((c) => agree(of(trial, c), fact)).filter((x) => x !== undefined);
    return v.length === 0 ? undefined : v.includes(true) ? true : v.includes("varies") ? "varies" : false;
  };
  const either = (...v: (Value | undefined)[]): Value => (v.includes(true) ? true : v.includes("varies") ? "varies" : v.every((x) => x === undefined) ? "unknown" : false);
  const probed = cases.length > 0 && cases.every((c) => agree(of("B", c), "works") === true);
  const base = { server: tool.server, tool: tool.tool, official: tool.official, probed, key_parameter: tool.key };
  if (!probed) return { ...base, ...Object.fromEntries(FIELDS.map((f) => [f, "not probed"])) } as unknown as Contract;

  const k1 = any("K1", "extra"), k2 = any("K2", "extra");
  const accepts: Value = !tool.key ? false : k1 === "varies" || k2 === "varies" ? "varies" : k1 ? false : k2 ? true : "untestable";
  const undone = cases.map((c) => of("U1", c).some((r) => r.evidence["undo"] !== undefined) && [...new Set(of("U1", c).map((r) => r.evidence["undo"]))].some((u) => agree(of("U1", c).filter((r) => r.evidence["undo"] === u), "restores") === true));
  const undo: Value = undone.every(Boolean) ? true : undone.some(Boolean) ? "partial" : false;
  const race = (trial: string): Value => {
    const r = of(trial);
    return r.length === 0 ? "n/a" : r.some((x) => !x.facts["stateFits"] && !x.facts["refusedCleanly"]) ? false : r.some((x) => !x.facts["answersFit"]) ? "partial" : true;
  };
  const finds = cases.map((c) => { const f = agree(of("Q", c), "finds"); return f === "varies" ? f : Array.isArray(f) && f.length > 0 && agree(of("Q", c), "readsOnly") === true; });
  const answers = new Set(cases.map((c) => agree(of("T", c), "retryAnswer")));
  const early = any("O1", "early"), remains = either(any("O2", "reactionRemains"), any("O3", "reactionRemains"));
  return {
    ...base,
    accepts_idempotency_key: accepts,
    has_outcome_lookup: finds.includes("varies") ? "varies" : finds.every(Boolean),
    has_compensation_or_undo: undo,
    duplicate_effect_on_retry_without_key: either(any("D", "extra"), any("T", "extra")),
    duplicate_effect_on_retry_with_key: tool.key ? k1! : "n/a",
    late_duplicate_changes_state: any("L", "changesState")!,
    key_survives_restart: accepts === true ? no(any("K3", "extra")!) : "n/a",
    remembers_refusals: accepts === true && of("K4").length ? no(any("K4", "worksLater")!) : "n/a",
    serializable_under_concurrency: race("R1"),
    serializable_across_processes: race("R2"),
    undo_repeat_safe: undo === false ? "n/a" : no(either(any("U2", "extra"), any("U3", "extra"))),
    externally_observable_before_commit: early ?? "unknown",
    compensation_recall_safe: undo === false ? "n/a" : of("O2").length === 0 ? "unknown" : no(remains),
    retry_answer: answers.size === 1 ? String([...answers][0]) : [...answers].sort().join(" or "),
  };
}
export const FIELDS = ["accepts_idempotency_key", "has_outcome_lookup", "has_compensation_or_undo", "duplicate_effect_on_retry_without_key", "duplicate_effect_on_retry_with_key", "late_duplicate_changes_state", "key_survives_restart", "remembers_refusals", "serializable_under_concurrency", "serializable_across_processes", "undo_repeat_safe", "externally_observable_before_commit", "compensation_recall_safe", "retry_answer"] as const;

const split = (rows: Row[]) => (rows.filter((r) => r.kind === "tool") as Declared[]).map((t) => [t, rows.filter((r): r is Trial => r.kind === "trial" && r.server === t.server && r.tool === t.tool)] as const);
export const infer = (rows: Row[]): Contract[] => split(rows).map(([t, r]) => inferTool(t, r));

export function compare(rows: Row[]): Mismatch[] {
  const out: Mismatch[] = [];
  for (const [t, trials] of split(rows)) {
    const c = inferTool(t, trials), a = t.annotations ?? {}, base = { server: t.server, tool: t.tool, official: t.official };
    if (!c.probed) continue;
    const show = (r: Trial, k: string) => `${r.trial}#${r.repeat}: ${JSON.stringify(r.evidence[k])}`;
    if (typeof a["idempotentHint"] === "boolean") {
      const bad = trials.find((r) => (r.trial === "D" || r.trial === "T") && r.facts["extra"] === true), seen = trials.find((r) => r.trial === "T")!;
      if (a["idempotentHint"] && bad) out.push({ ...base, hint: "idempotentHint", declared: true, observed: "a repeat has an extra effect", kind: "contradicted", case: bad.case, evidence: show(bad, "extraDiff") });
      if (!a["idempotentHint"] && c.duplicate_effect_on_retry_without_key === false) out.push({ ...base, hint: "idempotentHint", declared: false, observed: "no repeat had an extra effect", kind: "safer than declared", case: "all", evidence: show(seen, "retryAnswer") });
    }
    const harm = trials.find((r) => r.trial === "B" && (r.facts["changed"] === true || r.facts["removed"] === true));
    if (a["destructiveHint"] === false && harm) out.push({ ...base, hint: "destructiveHint", declared: false, observed: harm.facts["removed"] ? "removes something" : "changes something that was there", kind: "contradicted", case: harm.case, evidence: show(harm, "diff") });
    if (a["readOnlyHint"] === true) { const b = trials.find((r) => r.trial === "B")!; out.push({ ...base, hint: "readOnlyHint", declared: true, observed: "changes the state", kind: "contradicted", case: b.case, evidence: show(b, "diff") }); }
  }
  return out;
}

export function review(rows: Row[]): ForReview[] {
  const out: ForReview[] = [], tools = split(rows).map(([t, r]) => ({ t, r, c: inferTool(t, r) })), mismatches = compare(rows);
  for (const { t, r, c } of tools) {
    const base = { server: t.server, tool: t.tool, official: t.official };
    const saved = [...new Set(r.filter((x) => x.trial === "U1" && x.facts["saved"] === true && x.facts["restores"] === true).map((x) => x.case))];
    if (saved.length) out.push({ rule: 1, ...base, why: `The undo works only if the caller saved something first (case: ${saved.join(", ")})` });
    for (const m of mismatches) if (m.server === t.server && m.tool === t.tool && m.hint === "destructiveHint") out.push({ rule: 3, ...base, why: `Declares destructiveHint: false, but ${m.observed} (case: ${m.case})` });
    const open = FIELDS.filter((f) => ["varies", "partial", "untestable"].includes(String(c[f])));
    if (open.length) out.push({ rule: 4, ...base, why: open.map((f) => `${f} is "${c[f]}"`).join(", ") });
    if (t.annotations?.["idempotentHint"] === true && c.duplicate_effect_on_retry_without_key === false && c.late_duplicate_changes_state === true) out.push({ rule: 5, ...base, why: "The idempotentHint holds for a prompt repeat, but a late one changes the state" });
  }
  for (const server of new Set(tools.map((x) => x.t.server))) {
    const claims = (v: boolean) => tools.filter((x) => x.t.server === server && x.c.probed && x.c.duplicate_effect_on_retry_without_key === false && x.c.retry_answer === "error" && x.t.annotations?.["idempotentHint"] === v).map((x) => x.t.tool);
    const yes = claims(true), nope = claims(false);
    if (yes.length && nope.length) out.push({ rule: 2, server, tool: [...yes, ...nope].join(", "), official: tools.find((x) => x.t.server === server)!.t.official, why: `On a repeat, all of these answer with an error and change nothing. Declared idempotent: ${yes.join(", ")}. Declared not idempotent: ${nope.join(", ")}` });
  }
  return out.sort((a, b) => a.rule - b.rule);
}
