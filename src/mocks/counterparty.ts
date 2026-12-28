/** Somebody outside the system. Acts only when told to look, so that the order of events can be repeated.
 *  Reacts to every shipment notice that isn't withdrawn by the time of the look. A reaction is never taken back. */
import { existsSync, readFileSync } from "node:fs";

export interface Notice { kind: "shipped" | "recalled"; id: string; order: string }
export const readNotices = (file: string): Notice[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Notice) : []);

export class Counterparty {
  readonly file: string;
  readonly reactions: string[] = [];
  private seen = 0;
  constructor(file: string) { this.file = file; }
  look(): void {
    const all = readNotices(this.file), fresh = all.slice(this.seen), withdrawn = new Set(fresh.filter((n) => n.kind === "recalled").map((n) => n.id));
    this.seen = all.length;
    for (const n of fresh) if (n.kind === "shipped" && !withdrawn.has(n.id)) this.reactions.push(n.id);
  }
}
