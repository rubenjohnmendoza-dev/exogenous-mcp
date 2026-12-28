/** Carries out one guarded plan over real tool servers. The guards do the deciding: the same code runs all four arms of the benchmark. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { Call } from "../probe/specs.ts";
import type { Context, Step } from "./adapters.ts";
import type { Caps } from "./caps.ts";
import { strict, type Guards, type PlanModel } from "./model.ts";

export type Kind = "step" | "look" | "save" | "undo";
export class Crash extends Error {}
/** The way to the servers. Faults are injected behind it. `undefined` means that no answer came. */
export interface Wire { send(step: Step, kind: Kind, call: Call, exclusive: boolean): Promise<CallToolResult | undefined> }
export type Status = "completed" | "undone" | "person" | "refused to start";
export interface Outcome { status: Status; why: string }
export interface Event { plan_id: string; step: string; tool: string; event: string; outcome: string; flags?: Caps; guards?: Guards }

/** How long to wait before "nothing found" is believed. Assumes that a call takes effect, and shows up, within this time. */
export const BOUND_MS = 400;
const MAX_TRIES = 2;
type Status1 = "none" | "unk" | "ok" | "no";
interface Entry { step: string; what: "approved" | "rejected" | "saved" | "sent" | "ok" | "no" | "undo sent" | "undone"; answer?: CallToolResult }

export interface Guarded extends PlanModel { durable: boolean }

export class Mediator {
  readonly id: string;
  private readonly plan: Guarded; private readonly steps: Map<string, Step>; private readonly wire: Wire; private readonly context: Context;
  private readonly journal: string; private readonly person: (step: Step) => boolean; private readonly log: (e: Event) => void;
  private readonly st = new Map<string, Status1>(); private readonly saved = new Map<string, CallToolResult>(); private readonly approved = new Set<string>();
  private readonly undoing = new Set<string>(); private readonly undone = new Set<string>(); private rejected = false;
  private calls = 0;

  constructor(o: { id: string; plan: Guarded; steps: Step[]; wire: Wire; context: Context; journal: string; person: (step: Step) => boolean; log?: (e: Event) => void }) {
    this.id = o.id; this.plan = o.plan; this.steps = new Map(o.steps.map((s) => [s.id, s])); this.wire = o.wire; this.context = o.context; this.journal = o.journal; this.person = o.person; this.log = o.log ?? (() => {});
    if (o.plan.durable && existsSync(o.journal)) for (const l of readFileSync(o.journal, "utf8").split("\n").filter(Boolean)) this.apply(JSON.parse(l) as Entry, true);
  }
  private apply(e: Entry, replay = false): void {
    if (e.what === "approved") this.approved.add(e.step);
    if (e.what === "rejected") this.rejected = true;
    if (e.what === "saved") this.saved.set(e.step, e.answer!);
    if (e.what === "sent") { this.calls++; this.st.set(e.step, "unk"); }
    if (e.what === "ok") { this.st.set(e.step, "ok"); this.context.answers[e.step] = e.answer!; }
    if (e.what === "no") this.st.set(e.step, "no");
    if (e.what === "undo sent") { this.calls++; this.undoing.add(e.step); }
    if (e.what === "undone") this.undone.add(e.step);
    // Written before anything is sent, so a crash can't hide a call that may have gone out.
    if (!replay) appendFileSync(this.journal, JSON.stringify(e) + "\n");
  }
  private note(s: Step, event: string, outcome: string): void {
    const p = this.plan.steps.find((x) => x.id === s.id)!;
    this.log({ plan_id: this.id, step: s.id, tool: `${s.server} ${s.tool}`, event, outcome, flags: p.caps, guards: p.guards });
  }
  private get spent(): boolean { return this.plan.cap && this.calls >= this.plan.budget; }

  private forward(s: Step, g: Guards): Promise<CallToolResult | undefined> {
    const c = s.call(this.context);
    if (g.mode === "key" && s.keyParameter) c.args = { ...c.args, [s.keyParameter]: `${this.id}:${s.id}` };
    this.apply({ step: s.id, what: "sent" });
    return this.wire.send(s, "step", c, g.exclusive);
  }
  private settle(s: Step, r: CallToolResult | undefined, event: string): Status1 {
    if (!r) { this.note(s, event, "no answer"); return "unk"; }
    this.apply(r.isError ? { step: s.id, what: "no" } : { step: s.id, what: "ok", answer: r });
    this.note(s, event, r.isError ? "refused" : "works");
    return r.isError ? "no" : "ok";
  }
  private async look(s: Step, g: Guards): Promise<CallToolResult | undefined> {
    for (let i = 0; i < 2; i++) {
      if (i) await new Promise((r) => setTimeout(r, BOUND_MS));
      const r = await this.wire.send(s, "look", s.look!.call(this.context), g.exclusive), found = r && s.look!.there(r, this.context);
      if (found) return found;
    }
    return undefined;
  }

  async run(): Promise<Outcome> {
    const stop = (s: Step, why: string): Outcome => { this.note(s, "hand over", why); return { status: "person", why }; };
    for (const p of this.plan.steps) {
      const s = this.steps.get(p.id)!, g = p.guards;
      if (this.rejected || [...this.st.values()].includes("no")) break;
      let now = this.st.get(p.id) ?? "none";
      if (now === "ok") continue;
      if (now === "none") {
        if (g.gate && !this.approved.has(p.id)) {
          const yes = this.person(s);
          this.apply({ step: p.id, what: yes ? "approved" : "rejected" }); this.note(s, "approval", yes ? "yes" : "no");
          if (!yes) break;
        }
        if (this.spent) return stop(s, "no calls left");
        if (g.snapshot && s.save) { const old = await this.wire.send(s, "save", s.save(this.context), g.exclusive); if (!old) return stop(s, "the old value can't be read"); this.apply({ step: p.id, what: "saved", answer: old }); }
        now = this.settle(s, await this.forward(s, g), "send");
      }
      for (let tries = 0; now === "unk"; tries++) {
        const mode = (g.mode === "lookup" || g.mode === "lookup-person") && !s.look ? "person" : g.mode;
        if (mode === "person") return stop(s, "unknown: nobody knows if it happened");
        if (mode === "lookup" || mode === "lookup-person") {
          const found = await this.look(s, g);
          if (found) { this.apply({ step: p.id, what: "ok", answer: found }); this.note(s, "look", "it is there"); now = "ok"; break; }
          this.note(s, "look", "nothing found");
          if (mode === "lookup-person") return stop(s, "unknown: nothing found, and that isn't proof");
        }
        if (tries >= MAX_TRIES || this.spent) return stop(s, "unknown: no answer after all tries");
        now = this.settle(s, await this.forward(s, g), "send again");
      }
      if (now === "no") break;
    }
    if (!this.rejected && ![...this.st.values()].includes("no")) return { status: "completed", why: "" };
    for (const p of [...this.plan.steps].reverse()) {
      const s = this.steps.get(p.id)!, g = p.guards;
      if (this.st.get(p.id) !== "ok" || this.undone.has(p.id)) continue;
      if (!g.undo) { this.note(s, "undo", "not planned"); continue; }
      const c = s.undo?.(this.context, this.context.answers[p.id]!, this.saved.get(p.id));
      if (!c) return stop(s, "undo: the old value wasn't saved");
      for (let again = this.undoing.has(p.id); ; again = true) {
        if (again && !g.undoRetry) return stop(s, "undo: no answer, and it can't be sent twice");
        if (this.spent) return stop(s, "no calls left");
        this.apply({ step: p.id, what: "undo sent" });
        const r = await this.wire.send(s, "undo", c, g.exclusive);
        this.note(s, "undo", !r ? "no answer" : r.isError ? "failed" : "works");
        if (r?.isError) return stop(s, "undo: failed");
        if (r) { this.apply({ step: p.id, what: "undone" }); break; }
      }
    }
    return { status: "undone", why: "" };
  }

  /** The agent sends a step again. */
  async repeat(id: string): Promise<"recognised" | "sent again"> {
    const p = this.plan.steps.find((x) => x.id === id)!, s = this.steps.get(id)!;
    if (p.guards.ledger && this.st.has(id)) { this.note(s, "repeat", "recognised"); return "recognised"; }
    const c = s.call(this.context);
    if (p.guards.mode === "key" && s.keyParameter) c.args = { ...c.args, [s.keyParameter]: `${this.id}:${id}` };
    await this.wire.send(s, "step", c, p.guards.exclusive);
    this.note(s, "repeat", "sent again");
    return "sent again";
  }
  approvedSteps(): string[] { return this.plan.steps.filter((p) => strict(p.caps) && this.approved.has(p.id)).map((p) => p.id); }
}
