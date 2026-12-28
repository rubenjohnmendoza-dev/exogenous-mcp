/** The four ways of running the same workflow. */
import type { Step } from "./adapters.ts";
import { idOf, type Caps, type CapsTable } from "./caps.ts";
import type { Guarded } from "./mediator.ts";
import { strict, type Guards } from "./model.ts";
import { bare, bestMode, repair, type Repaired, type Task } from "./repair.ts";

export const ARMS = ["naive", "annotations", "contracts", "repaired"] as const;
export type Arm = (typeof ARMS)[number];
export type Hints = Map<string, Record<string, unknown>>;

export const MAX_AGENTS = 3;
export const budgetFor = (steps: Step[]): number => 4 * steps.length + 2;

export function capsOf(s: Step, table: CapsTable): Caps {
  const c = table.get(idOf(s.server, s.tool));
  if (!c) throw new Error(`${s.server} ${s.tool} has no contract, so no plan may use it`);
  return s.private ? { ...c, visible: false, early: false } : c;
}
export const taskOf = (steps: Step[], table: CapsTable): Task => ({ budget: budgetFor(steps), steps: steps.map((s) => ({ id: s.id, caps: capsOf(s, table), ...(s.after ? { after: s.after } : {}) })) });

/** Returns undefined for the plan when no safe one exists: then nothing is started. */
export function planFor(arm: Arm, steps: Step[], table: CapsTable, hints: Hints): { plan?: Guarded; repair?: Repaired } {
  const task = taskOf(steps, table), budget = task.budget, build = (f: (s: Step, c: Caps) => Guards) => ({ budget, cap: arm !== "naive", durable: arm !== "naive", steps: steps.map((s, i) => ({ id: s.id, caps: task.steps[i]!.caps, guards: f(s, task.steps[i]!.caps) })) });
  switch (arm) {
    // Sends again when no answer comes. Keeps no record, and starts from the beginning after a crash.
    case "naive": return { plan: build(bare) };
    // Believes what the tools declare. A missing destructiveHint counts as true, as the specification says.
    case "annotations": return { plan: build((s) => {
      const h = hints.get(idOf(s.server, s.tool)) ?? {}, again = h["idempotentHint"] === true, u = s.undoTool ? hints.get(idOf(s.server, s.undoTool)) ?? {} : {};
      return { mode: again ? "blind" : "person", gate: h["destructiveHint"] !== false, undo: s.undo !== undefined, snapshot: false, undoRetry: u["idempotentHint"] === true, ledger: !again, exclusive: false };
    }) };
    // Treats each call by its observed contract, but never looks at the plan as a whole.
    case "contracts": return { plan: build((_s, c) => ({ mode: bestMode(c), gate: strict(c), undo: c.undo !== "none", snapshot: c.undo === "snapshot", undoRetry: c.undoRepeatSafe, ledger: true, exclusive: c.raceUnsafe })) };
    case "repaired": { const r = repair(task); return r.status === "no safe plan" ? { repair: r } : { repair: r, plan: { ...r.plan, durable: true } }; }
  }
}
