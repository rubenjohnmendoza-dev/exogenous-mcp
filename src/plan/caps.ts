/** What a tool is known to do, reduced to what the plan checker needs. Made from the probe data, never from a hint. */
import type { Declared, Row, Trial } from "../probe/harness.ts";
import { infer, review } from "../probe/infer.ts";

export interface Caps {
  /** Same key, one effect, also after a restart and also for refusals. */
  key: boolean;
  lookup: boolean;
  undo: "none" | "plain" | "snapshot";
  undoRepeatSafe: boolean;
  /** Sending again without a key can do harm: at once, or later, after somebody else's change. Nobody knows how late a retry will be. */
  dup: boolean;
  /** A repeat may answer with an error although the first call worked. */
  retryError: boolean;
  /** Two calls at once from two processes can go wrong. */
  raceUnsafe: boolean;
  /** People outside can see the effect. */
  visible: boolean;
  /** They can see it before it has happened. */
  early: boolean;
}

export type CapsTable = Map<string, Caps>;
export const idOf = (server: string, tool: string): string => `${server} ${tool}`;

/** Tools that weren't probed are left out, so no plan can use them. "partial" and "varies" count as no. */
export function capsFrom(rows: Row[]): CapsTable {
  const out: CapsTable = new Map(), people = review(rows);
  for (const c of infer(rows)) {
    if (!c.probed) continue;
    const saved = people.some((p) => p.rule === 1 && p.server === c.server && p.tool === c.tool);
    const told = rows.some((r) => r.kind === "trial" && r.server === c.server && r.tool === c.tool && r.trial === "O1" && r.facts["told"] === true);
    const known = c.externally_observable_before_commit !== "unknown";
    out.set(idOf(c.server, c.tool), {
      key: c.accepts_idempotency_key === true && c.key_survives_restart === true && c.remembers_refusals === true,
      lookup: c.has_outcome_lookup === true,
      undo: c.has_compensation_or_undo !== true ? "none" : saved ? "snapshot" : "plain",
      undoRepeatSafe: c.undo_repeat_safe === true,
      dup: c.duplicate_effect_on_retry_without_key !== false || c.late_duplicate_changes_state !== false,
      retryError: String(c.retry_answer).includes("error"),
      raceUnsafe: ![true, "n/a"].includes(c.serializable_across_processes as never) || c.serializable_under_concurrency !== true,
      // Unknown counts as visible. A workflow can say that its data is private.
      visible: known ? told : true,
      early: c.externally_observable_before_commit !== false && known,
    });
  }
  return out;
}
export const hintsFrom = (rows: Row[]): Map<string, Record<string, unknown>> => new Map((rows.filter((r) => r.kind === "tool") as Declared[]).map((d) => [idOf(d.server, d.tool), d.annotations ?? {}]));
export type { Trial };
