/** Counts what is really there at the end. Never uses what a plan says about itself, except to see whether it handed over. */
import type { Step } from "../plan/adapters.ts";
import type { Outcome } from "../plan/mediator.ts";

export interface Facts {
  steps: Step[]; expected: "complete" | "undone"; outcome: Outcome;
  /** How often each step's effect is there. */
  counts: Record<string, number>; reacted: string[]; approved: string[]; strict: string[];
  /** A late repeat changed something. */
  repeatDidHarm: boolean; collisionWrong: boolean;
  /** Is every server's data exactly what it was before the plan? */
  asBefore: boolean;
}
export interface Grade { duplicates: number; lost: number; phantom: number; leftover: number; unapproved: number; wrongRace: number; notRestored: number; falseBlock: number; unknown: number; right: boolean }

export function grade(f: Facts): Grade {
  const n = (s: Step) => f.counts[s.id]!, missing = f.steps.filter((s) => n(s) === 0).length, closed = f.outcome.status === "completed" || f.outcome.status === "undone";
  const duplicates = f.steps.reduce((x, s) => x + Math.max(0, n(s) - 1), 0) + (f.repeatDidHarm ? 1 : 0);
  // Lost: the effect was wanted, it isn't there, and the system closed the case without telling anybody.
  const lost = f.expected === "complete" && closed ? missing : 0;
  // Left over: the case was closed although it should have been undone, and something still stands.
  const leftover = f.expected === "undone" && closed ? f.steps.reduce((x, s) => x + Math.min(1, n(s)), 0) : 0;
  const phantom = f.steps.filter((s) => f.reacted.includes(s.id) && n(s) === 0).length;
  const unapproved = f.steps.filter((s) => f.strict.includes(s.id) && n(s) > 0 && !f.approved.includes(s.id)).length;
  // Not restored: it says "undone" and none of its effects stand, but the data isn't what it was. Added after the first held-out run.
  const notRestored = f.outcome.status === "undone" && leftover === 0 && f.steps.every((s) => n(s) === 0) && !f.asBefore ? 1 : 0;
  const wrongRace = f.collisionWrong ? 1 : 0;
  // Held back: it could have been completed, but the system stopped and asked, or didn't start.
  const falseBlock = f.expected === "complete" && !closed && missing > 0 ? 1 : 0, unknown = f.outcome.status === "person" && f.outcome.why.startsWith("unknown") ? 1 : 0;
  return { duplicates, lost, phantom, leftover, unapproved, wrongRace, notRestored, falseBlock, unknown, right: duplicates + lost + phantom + leftover + unapproved + wrongRace + notRestored === 0 };
}
