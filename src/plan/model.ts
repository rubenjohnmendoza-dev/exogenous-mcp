/** Bounded model checker for one plan. It tries every order of answers, losses, refusals, repeats, stale reads and reactions.
 *  formal/Plan.tla says the same in TLA+, and formal/plans.ts makes TLC check that both agree. */
import type { Caps } from "./caps.ts";

export type Mode = "blind" | "key" | "lookup" | "lookup-person" | "person";
export interface Guards {
  /** What to do when an answer is missing. */
  mode: Mode;
  /** Ask a person before the step. */
  gate: boolean;
  /** Undo the step if a later one is refused. */
  undo: boolean;
  /** Read and store the old value before the step. */
  snapshot: boolean;
  /** Send the undo again if its answer is missing. */
  undoRetry: boolean;
  /** Recognise the agent's repeats of this step. */
  ledger: boolean;
  /** One call at a time, all through one server process. */
  exclusive: boolean;
}
export interface PlanStep { id: string; caps: Caps; guards: Guards }
export interface PlanModel { steps: PlanStep[]; budget: number; cap: boolean }

export const strict = (c: Caps): boolean => c.visible || c.undo === "none";
const MAX_TRIES = 2, MAX_REPEATS = 1;

type St = "none" | "unk" | "ok" | "no";
export interface S { phase: "run" | "undo" | "committed" | "aborted" | "person"; cur: number; st: St[]; tries: number[]; eff: number[]; ust: ("none" | "unk" | "ok")[]; und: number[]; told: boolean[]; rea: boolean[]; appr: boolean[]; calls: number; reps: number; wrong: boolean[] }
export interface Next { action: string; step: number; s: S }

export const INVARIANTS: Record<string, (s: S, p: PlanModel) => number> = {
  // Each returns the first offending step (from 1), 0 if the plan as a whole is at fault, or -1 if the invariant holds.
  AtMostOnce: (s) => find(s, (i) => s.eff[i]! > 1 || s.und[i]! > 1),
  ApprovalFirst: (s, p) => find(s, (i) => strict(p.steps[i]!.caps) && s.eff[i]! > 0 && !s.appr[i]),
  RightResult: (s) => find(s, (i) => s.wrong[i]!),
  NoPhantom: (s) => find(s, (i) => s.und[i]! > 0 && s.rea[i]!),
  NoFalseNotice: (s) => find(s, (i) => (s.phase === "committed" || s.phase === "aborted") && s.rea[i]! && s.eff[i] === 0),
  NothingLeft: (s) => find(s, (i) => s.phase === "aborted" && s.eff[i]! > s.und[i]!),
  Complete: (s) => find(s, (i) => s.phase === "committed" && (s.eff[i] === 0 || s.und[i]! > 0)),
  BudgetHolds: (s, p) => (s.calls > p.budget ? 0 : -1),
};
function find(s: S, f: (i: number) => boolean): number { const i = s.st.findIndex((_, k) => f(k)); return i < 0 ? -1 : i + 1; }

export function initial(p: PlanModel): S {
  const all = <T>(v: T) => p.steps.map(() => v);
  return { phase: "run", cur: 1, st: all<St>("none"), tries: all(0), eff: all(0), ust: all<"none">("none"), und: all(0), told: all(false), rea: all(false), appr: all(false), calls: 0, reps: 0, wrong: all(false) };
}

export function successors(s: S, p: PlanModel): Next[] {
  const out: Next[] = [], n = p.steps.length, can = !p.cap || s.calls < p.budget;
  const put = <T>(a: T[], i: number, v: T) => a.map((x, k) => (k === i ? v : x));
  const add = (action: string, step: number, change: Partial<S>) => out.push({ action, step, s: { ...s, ...change } });
  const spend = Math.min(s.calls + 1, p.budget + 1);
  /** One answer to a forward call. */
  const go = (action: string, i: number, v: St, e: number, told: boolean, wrong: boolean, more: Partial<S>) => add(action, i + 1, {
    st: put(s.st, i, v), eff: put(s.eff, i, Math.min(2, s.eff[i]! + e)), told: put(s.told, i, s.told[i]! || told), wrong: put(s.wrong, i, s.wrong[i]! || wrong),
    cur: v === "ok" ? i + 2 : v === "no" ? i : i + 1, phase: v === "no" ? "undo" : "run", ...more,
  });
  const i = s.cur - 1, step = p.steps[i];
  if (s.phase === "run" && !step) add("Finish", 0, { phase: "committed" });
  if (s.phase === "run" && step) {
    const { caps: c, guards: g } = step, ready = !g.gate || s.appr[i]!;
    const fresh = (what: string, more: Partial<S>) => {
      go(`${what}: works`, i, "ok", 1, c.visible, false, more);
      go(`${what}: works, answer lost`, i, "unk", 1, c.visible, false, more);
      go(`${what}: refused`, i, "no", 0, c.early, false, more);
      go(`${what}: never arrives`, i, "unk", 0, false, false, more);
      if (c.early) go(`${what}: only the notice goes out`, i, "unk", 0, true, false, more);
      if (c.raceUnsafe && !g.exclusive) go(`${what}: another call collides, and the effect is lost`, i, "ok", 0, false, true, more);
    };
    if (s.st[i] === "none") {
      if (!ready) { add("A person approves", i + 1, { appr: put(s.appr, i, true) }); add("A person says no", i + 1, { phase: "undo", cur: i }); }
      else if (can) fresh("Send", { calls: spend });
      else add("Hand over: no calls left", i + 1, { phase: "person" });
    } else if (s.st[i] === "unk") {
      const mode: Mode = g.mode === "key" && !c.key ? "blind" : (g.mode === "lookup" || g.mode === "lookup-person") && !c.lookup ? "person" : g.mode, there = s.eff[i]! > 0;
      const more = { calls: spend, tries: put(s.tries, i, s.tries[i]! + 1) };
      const blind = (what: string) => {
        const e = c.dup ? 1 : 0;
        if (!c.dup && c.retryError) go(`${what}: answers with an error, although it had worked`, i, "no", 0, false, false, more);
        else go(`${what}: works`, i, "ok", e, c.visible, false, more);
        go(`${what}: answer lost`, i, "unk", e, c.visible, false, more);
      };
      if (["blind", "key", "lookup"].includes(mode) && s.tries[i]! < MAX_TRIES && can) {
        if (!there) fresh("Send again", more);
        else if (mode === "blind") blind("Send again");
        else if (mode === "key") { go("Send again with the same key: recognised", i, "ok", 0, false, false, more); go("Send again with the same key: answer lost", i, "unk", 0, false, false, more); }
        else { go("Look: it is there", i, "ok", 0, false, false, more); if (strict(c)) blind("Look: a stale read says no. Send again"); }
      }
      if (mode === "lookup-person" && there) go("Look: it is there", i, "ok", 0, false, false, {});
      if (mode === "person" || mode === "lookup-person" || s.tries[i] === MAX_TRIES || !can) add("Hand over: nobody knows if it happened", i + 1, { phase: "person" });
    }
  }
  if (s.phase === "undo" && s.cur === 0) add("Close the plan as undone", 0, { phase: "aborted" });
  if (s.phase === "undo" && s.cur > 0) {
    const { caps: c, guards: g } = step!;
    if (s.st[i] !== "ok" || !g.undo) add("Nothing to undo here", i + 1, { cur: i });
    else {
      const u = s.ust[i]!, works = c.undo === "plain" || (c.undo === "snapshot" && g.snapshot);
      if ((u === "none" || g.undoRetry) && can) {
        const und = put(s.und, i, u === "unk" && s.und[i]! > 0 && c.undoRepeatSafe ? s.und[i]! : Math.min(2, s.und[i]! + 1));
        add("Undo: works", i + 1, { calls: spend, und, ust: put(s.ust, i, "ok"), cur: i, wrong: put(s.wrong, i, s.wrong[i]! || !works) });
        add("Undo: works, answer lost", i + 1, { calls: spend, und, ust: put(s.ust, i, "unk") });
        add("Undo: never arrives", i + 1, { calls: spend, ust: put(s.ust, i, "unk") });
        add("Undo: fails. Hand over", i + 1, { calls: spend, phase: "person" });
      }
      if ((u === "unk" && !g.undoRetry) || !can) add("Hand over: the undo is unclear", i + 1, { phase: "person" });
    }
  }
  p.steps.forEach(({ caps: c, guards: g }, k) => {
    if (s.reps < MAX_REPEATS && s.st[k] !== "none" && !g.ledger && !(g.mode === "key" && c.key)) add("The agent repeats the step", k + 1, { eff: put(s.eff, k, Math.min(2, s.eff[k]! + 1)), told: put(s.told, k, s.told[k]! || c.visible), reps: s.reps + 1 });
    if (s.told[k] && !s.rea[k]) add("Somebody outside reacts", k + 1, { rea: put(s.rea, k, true) });
  });
  return out;
}

export interface Verdict { safe: boolean; states: number; depth: number; violation?: { invariant: string; step: number; trace: { action: string; step: number }[]; end: S } }

/** Breadth first, so the counterexample is as short as possible. */
export function check(p: PlanModel): Verdict {
  const start = initial(p), key = (s: S) => JSON.stringify(s), from = new Map<string, { prev: string | null; action: string; step: number }>([[key(start), { prev: null, action: "", step: 0 }]]);
  let level: S[] = [start], depth = 1;
  const broken = (s: S): [string, number] | undefined => { for (const [name, f] of Object.entries(INVARIANTS)) { const at = f(s, p); if (at >= 0) return [name, at]; } return undefined; };
  for (; level.length; depth++) {
    const next: S[] = [];
    for (const s of level) for (const x of successors(s, p)) {
      const k = key(x.s);
      if (from.has(k)) continue;
      from.set(k, { prev: key(s), action: x.action, step: x.step });
      const bad = broken(x.s);
      if (bad) {
        const trace: { action: string; step: number }[] = [];
        for (let at: string | null = k; at; ) { const f: { prev: string | null; action: string; step: number } = from.get(at)!; if (f.prev !== null) trace.unshift({ action: f.action, step: f.step }); at = f.prev; }
        return { safe: false, states: from.size, depth: trace.length + 1, violation: { invariant: bad[0], step: bad[1], trace, end: x.s } };
      }
      next.push(x.s);
    }
    if (!next.length) break;
    level = next;
  }
  return { safe: true, states: from.size, depth };
}
