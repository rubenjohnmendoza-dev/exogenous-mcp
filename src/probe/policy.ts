/** What the system does about each row that the rules left to a person. Conservative on purpose: when in doubt, the tool
 *  is treated as the more dangerous thing. Observed behaviour decides. A declared hint never makes anything less strict. */
import type { ForReview } from "./infer.ts";

export const POLICIES: Record<number, { id: string; text: string; effect: string }> = {
  1: { id: "undo-needs-snapshot", text: "The undo counts only in a plan that reads and stores the old value before the effect. Without that, the tool is treated as having no undo.", effect: "undo = with snapshot" },
  2: { id: "ignore-disagreeing-hints", text: "The hints are ignored. All these tools get the same treatment, because they behaved the same: a prompt repeat changes nothing, a late one may, and an error on a retry doesn't mean that the first call failed.", effect: "no blind retry" },
  3: { id: "observed-change-is-destructive", text: "A tool that was seen to replace or remove something is treated as destructive, whatever it declares.", effect: "destructive = yes" },
  4: { id: "partial-is-no", text: "A capability that works only in some cases is treated as missing. A partial undo is no undo. If a tool sometimes refuses one of two calls in a race, calls to it are sent one at a time.", effect: "partial = no" },
  5: { id: "idempotent-hint-is-not-a-licence", text: "The hint doesn't permit a blind retry. A repeat from the agent is recognised and not sent again, and after a lost answer the plan looks before it retries.", effect: "no blind retry, repeats are recognised" },
};
export function resolve(r: ForReview): string {
  const p = POLICIES[r.rule];
  if (!p) throw new Error(`No policy for rule ${r.rule}`);
  return `${p.id}: ${p.effect}`;
}
