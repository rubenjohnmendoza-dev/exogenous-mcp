/** Counterexample-guided repair. The checker finds a way in which the plan goes wrong, one operator answers it, and the checker looks again. */
import type { Caps } from "./caps.ts";
import { check, strict, type Guards, type Mode, type PlanModel, type PlanStep, type Verdict } from "./model.ts";

export interface TaskStep { id: string; caps: Caps; /** Steps that must come before this one. */ after?: string[] }
export interface Task { steps: TaskStep[]; budget: number }

export const OPERATORS = {
  "lookup-before-retry": "Look whether the effect is there before sending again",
  "stable-key": "Send the same idempotency key every time",
  "recognise-repeats": "Keep a record of each step and don't carry it out twice",
  "one-at-a-time": "Send calls to this tool one at a time, through one server process",
  reorder: "Move a step that can't be taken back, or that outsiders see, behind the steps that can still fail",
  "add-undo": "Undo the step if a later one is refused",
  "save-old-value": "Read and store the old value first, so that the undo can restore it",
  "undo-once": "Never send an undo twice. A person checks if its answer is missing",
  "ask-first": "A person approves the step before it is sent",
  "ask-if-unclear": "Never retry. A person checks if the answer is missing",
  "limit-calls": "Stop at the call budget",
} as const;
export type Operator = keyof typeof OPERATORS;
export interface Applied { operator: Operator; step: string; because: string; trace: string[] }
export interface Repaired {
  status: "safe as given" | "repaired" | "no safe plan";
  plan: PlanModel; verdict: Verdict; first: Verdict; applied: Applied[]; dropped: Operator[];
  /** Why no operator was left, and how many variants were tried to confirm it. */
  reason?: string; tried?: number; rounds: number;
}

export const bare = (): Guards => ({ mode: "blind", gate: false, undo: false, snapshot: false, undoRetry: true, ledger: false, exclusive: false });
export const bestMode = (c: Caps): Mode => (c.key ? "key" : !c.lookup ? "person" : strict(c) ? "lookup-person" : "lookup");
const modeOperator = (m: Mode): Operator => (m === "key" ? "stable-key" : m === "person" ? "ask-if-unclear" : "lookup-before-retry");

/** Safe-to-undo steps first and the others last, as far as the task's own order allows. Otherwise the order stays as it was. */
export function reordered(steps: PlanStep[], task: Task): PlanStep[] {
  const left = [...steps], out: PlanStep[] = [], after = (s: PlanStep) => task.steps.find((t) => t.id === s.id)!.after ?? [];
  while (left.length) {
    const ready = left.filter((s) => after(s).every((a) => out.some((o) => o.id === a))), next = ready.find((s) => !strict(s.caps)) ?? ready[0]!;
    out.push(next); left.splice(left.indexOf(next), 1);
  }
  return out;
}

/** The operator that answers this counterexample, or the reason why there is none. */
function answer(p: PlanModel, v: Verdict, task: Task): { operator: Operator; step: PlanStep | undefined; change: () => void } | string {
  const x = v.violation!, k = x.step - 1, s = p.steps[k]!, g = s?.guards, last = x.trace.at(-1)!.action, repeated = x.trace.some((t) => t.action === "The agent repeats the step" && t.step === x.step);
  const set = (operator: Operator, change: () => void) => ({ operator, step: s as PlanStep | undefined, change });
  const mode = () => { const m = bestMode(s.caps); return g.mode !== m ? set(modeOperator(m), () => { g.mode = m; }) : `${s.id}: even the safest way of retrying isn't enough`; };
  const move = (why: string) => { const next = reordered(p.steps, task); return next.some((n, i) => n !== p.steps[i]) ? set("reorder", () => { p.steps = next; }) : why; };
  switch (x.invariant) {
    case "BudgetHolds": return { operator: "limit-calls", step: undefined, change: () => { p.cap = true; } };
    case "ApprovalFirst": return set("ask-first", () => { g.gate = true; });
    case "RightResult": case "Complete": return x.end.und[k]! > 0 ? set("save-old-value", () => { g.snapshot = true; }) : set("one-at-a-time", () => { g.exclusive = true; });
    case "AtMostOnce":
      if (x.end.und[k]! > 1) return set("undo-once", () => { g.undoRetry = false; });
      return repeated && !g.ledger ? set("recognise-repeats", () => { g.ledger = true; }) : mode();
    case "NothingLeft":
      if (repeated && !g.ledger) return set("recognise-repeats", () => { g.ledger = true; });
      if (x.end.st[k] === "no") return mode();
      if (!strict(s.caps) && !g.undo) return set("add-undo", () => { g.undo = true; });
      return move(`${s.id} ${s.caps.visible ? "is seen by outsiders" : "can't be undone"}, and a later step can still be refused`);
    case "NoPhantom": return move(`${s.id} is seen by outsiders before a later step is certain, so undoing it can't take back their reaction`);
    case "NoFalseNotice": return `${s.id} tells outsiders before it is certain that it will happen`;
    default: return `no operator answers ${x.invariant} (${last})`;
  }
}

const copy = (p: PlanModel): PlanModel => ({ ...p, steps: p.steps.map((s) => ({ ...s, guards: { ...s.guards } })) });

/** `choose` is only replaced in a test, to show that a repair that gives up too early is found out. */
export function repair(task: Task, choose: typeof answer = answer): Repaired {
  const plan: PlanModel = { steps: task.steps.map((s) => ({ id: s.id, caps: s.caps, guards: bare() })), budget: task.budget, cap: false }, applied: Applied[] = [], dropped: Operator[] = [];
  const first = check(plan);
  let v = first, rounds = 1;
  while (!v.safe) {
    const a = choose(plan, v, task);
    if (typeof a === "string") {
      const all = exhaustive(task);
      if (all.safe) throw new Error(`The repair gave up (${a}), but a safe plan exists`);
      return { status: "no safe plan", plan, verdict: v, first, applied, dropped, reason: a, tried: all.tried, rounds };
    }
    if (rounds > 60) throw new Error("The repair doesn't come to an end");
    applied.push({ operator: a.operator, step: a.step?.id ?? "plan", because: v.violation!.invariant, trace: v.violation!.trace.map((t) => `${t.step ? `${plan.steps[t.step - 1]!.id}: ` : ""}${t.action}`) });
    a.change();
    v = check(plan); rounds++;
  }
  // Take each guard away again. If the plan stays safe without it, it wasn't needed.
  for (const [i, s] of plan.steps.entries()) for (const [k, off] of Object.entries(bare()) as [keyof Guards, never][]) {
    if (s.guards[k] === off) continue;
    const less = copy(plan); (less.steps[i]!.guards[k] as unknown) = off;
    const w = check(less); rounds++;
    if (w.safe) { const gone = applied.findLast((a) => a.step === s.id && GUARD[a.operator] === k)!; dropped.push(gone.operator); applied.splice(applied.indexOf(gone), 1); s.guards[k] = off; v = w; }
  }
  return { status: applied.length ? "repaired" : "safe as given", plan, verdict: v, first, applied, dropped, rounds };
}
const GUARD: Partial<Record<Operator, keyof Guards>> = { "lookup-before-retry": "mode", "stable-key": "mode", "ask-if-unclear": "mode", "recognise-repeats": "ledger", "one-at-a-time": "exclusive", "add-undo": "undo", "save-old-value": "snapshot", "undo-once": "undoRetry", "ask-first": "gate" };

function* orders(task: Task, done: TaskStep[] = []): Generator<TaskStep[]> {
  if (done.length === task.steps.length) yield done;
  for (const s of task.steps) if (!done.includes(s) && (s.after ?? []).every((a) => done.some((d) => d.id === a))) yield* orders(task, [...done, s]);
}
/** Every allowed order and every choice of undos, with the strongest setting of all other guards. A weaker guard only allows more. */
export function exhaustive(task: Task): { safe: boolean; tried: number } {
  let tried = 0, safe = false;
  for (const order of orders(task)) for (let bits = 0; bits < 2 ** order.length; bits++) {
    if (order.some((s, i) => bits & (1 << i) && s.caps.undo === "none")) continue;
    tried++;
    safe ||= check({ budget: task.budget, cap: true, steps: order.map((s, i) => ({ id: s.id, caps: s.caps, guards: { mode: s.caps.key ? "key" : "person", gate: strict(s.caps), undo: Boolean(bits & (1 << i)), snapshot: true, undoRetry: false, ledger: true, exclusive: true } })) }).safe;
  }
  return { safe, tried };
}
