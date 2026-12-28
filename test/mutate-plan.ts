/** Sabotage check of the plan checker, the repair, the mediator, the grading and the benchmark (Phase C). */
import { sabotage, type Mutant } from "./sabotage.ts";

const M = "src/plan/model.ts", R = "src/plan/repair.ts", X = "src/plan/mediator.ts", K = "src/plan/caps.ts", D = "src/plan/delegation.ts", W = "src/bench/world.ts", G = "src/bench/grade.ts", A = "src/plan/arms.ts";
const mutants: Mutant[] = [
  // Checker
  ["the checker ignores lost answers", M, "go(`${what}: works, answer lost`, i, \"unk\", 1, c.visible, false, more);", ""],
  ["the checker ignores refusals", M, "go(`${what}: refused`, i, \"no\", 0, c.early, false, more);", ""],
  ["the checker ignores the agent's repeats", M, "if (s.reps < MAX_REPEATS &&", "if (false &&"],
  ["the checker ignores reactions", M, "if (s.told[k] && !s.rea[k])", "if (false)"],
  ["the checker ignores stale reads", M, "if (strict(c)) blind(\"Look: a stale read says no. Send again\");", ""],
  ["the checker ignores races", M, "if (c.raceUnsafe && !g.exclusive)", "if (false)"],
  ["the checker forgets phantom compensation", M, "s.und[i]! > 0 && s.rea[i]!),", "false),"],
  ["the checker forgets what is left behind", M, 's.phase === "aborted" && s.eff[i]! > s.und[i]!', "false"],
  ["the checker forgets approvals", M, "strict(p.steps[i]!.caps) && s.eff[i]! > 0 && !s.appr[i]", "false"],
  ["the checker forgets the budget", M, "(s.calls > p.budget ? 0 : -1)", "(-1)"],
  ["the checker trusts a key that the server ignores", M, 'g.mode === "key" && !c.key ? "blind" : ', ""],
  // Repair
  ["repair: no lookup before a retry", R, "strict(c) ? \"lookup-person\" : \"lookup\");", "\"blind\");"],
  ["repair: a key is used although it isn't honoured", R, "(c.key ? \"key\" :", "(true ? \"key\" :"],
  ["repair: the visible step isn't moved", R, "ready.find((s) => !strict(s.caps)) ?? ready[0]!", "ready[0]!"],
  ["repair: the task's order is ignored", R, "after(s).every((a) => out.some((o) => o.id === a))", "true"],
  ["repair: no undo is added", R, 'return set("add-undo", () => { g.undo = true; });', "return `${s.id}: none`;"],
  ["repair: no approval is added", R, "() => { g.gate = true; }", "() => {}"],
  ["repair: nothing is minimal", R, "if (w.safe) {", "if (false) {"],
  ["no safe plan: the last broken plan is called repaired", R, 'return { status: "no safe plan", plan,', 'return { status: "repaired", plan,'],
  ["no safe plan: the search isn't done", R, "if (all.safe) throw", "if (false) throw"],
  ["the search ignores the task's order", R, "&& (s.after ?? []).every((a) => done.some((d) => d.id === a))", ""],
  // Contracts
  ["contracts: partial counts as yes", K, "c.has_compensation_or_undo !== true ?", "c.has_compensation_or_undo === false ?"],
  ["contracts: a key that is forgotten counts", K, "&& c.key_survives_restart === true && c.remembers_refusals === true", ""],
  ["contracts: unknown counts as invisible", K, "visible: known ? told : true", "visible: known ? told : false"],
  ["contracts: the need for the old value is dropped", K, 'saved ? "snapshot" : "plain"', '"plain"'],
  ["contracts: only a prompt repeat counts as harm", K, " || c.late_duplicate_changes_state !== false", ""],
  ["contracts: unprobed tools may be used", K, "if (!c.probed) continue;", ""],
  // Mediator
  ["mediator: no lookup before a retry", X, 'if (mode === "lookup" || mode === "lookup-person") {', "if (false) {"],
  ["mediator: one look is enough", X, "for (let i = 0; i < 2; i++) {", "for (let i = 0; i < 1; i++) {"],
  ["mediator: it doesn't wait between two looks", X, "setTimeout(r, BOUND_MS)", "setTimeout(r, 0)"],
  ["mediator: the key changes", X, "if (g.mode === \"key\" && s.keyParameter) c.args = { ...c.args, [s.keyParameter]: `${this.id}:${s.id}` };", "if (g.mode === \"key\" && s.keyParameter) c.args = { ...c.args, [s.keyParameter]: `${this.id}:${s.id}:${this.calls}` };"],
  ["mediator: the key isn't sent", X, "if (g.mode === \"key\" && s.keyParameter) c.args = {", "if (false) c.args = {"],
  ["mediator: the approval gate is off", X, "if (g.gate && !this.approved.has(p.id)) {", "if (false) {"],
  ["mediator: a no is ignored", X, "if (!yes) break;", ""],
  ["mediator: the order of the plan is ignored", X, "for (const p of this.plan.steps) {\n      const s = this.steps.get(p.id)!, g = p.guards;\n      if (this.rejected", "for (const p of [...this.plan.steps].reverse()) {\n      const s = this.steps.get(p.id)!, g = p.guards;\n      if (this.rejected"],
  ["mediator: compensation is removed", X, 'if (!g.undo) { this.note(s, "undo", "not planned"); continue; }', "continue;"],
  ["mediator: the oldest step is undone first", X, "[...this.plan.steps].reverse()) {\n      const s = this.steps.get(p.id)!, g = p.guards;\n      if (this.st", "[...this.plan.steps]) {\n      const s = this.steps.get(p.id)!, g = p.guards;\n      if (this.st"],
  ["mediator: an undo is always sent again", X, "if (again && !g.undoRetry)", "if (false)"],
  ["mediator: a failed undo is called done", X, 'if (r?.isError) return stop(s, "undo: failed");', ""],
  ["mediator: the old value isn't saved", X, "if (g.snapshot && s.save) {", "if (false) {"],
  ["mediator: the record is written after the call", X, 'this.apply({ step: s.id, what: "sent" });\n    return this.wire.send(s, "step", c, g.exclusive);', 'return this.wire.send(s, "step", c, g.exclusive).then((r) => { this.apply({ step: s.id, what: "sent" }); return r; });'],
  ["mediator: the record isn't read after a crash", X, "if (o.plan.durable && existsSync(o.journal))", "if (false)"],
  ["mediator: repeats are passed on", X, "if (p.guards.ledger && this.st.has(id))", "if (false)"],
  ["mediator: the budget is ignored", X, "return this.plan.cap && this.calls >= this.plan.budget;", "return false;"],
  ["mediator: not found is taken as proof", X, 'if (mode === "lookup-person") return stop', "if (false) return stop"],
  // Fail closed
  ["a plan without a safe version is started anyway", A, 'r.status === "no safe plan" ? { repair: r } :', ""],
  ["one at a time: the other agent isn't made to wait", W, "= exclusive ? [", "= false ? ["],
  // Delegation
  ["delegation: a child may have more tools", D, "if (!p.tools.includes(t))", "if (false)"],
  ["delegation: anybody may create agents", D, "if (!p.mayDelegate)", "if (false)"],
  ["delegation: calls aren't counted", D, "if (used + handedOut >= a.calls)", "if (false)"],
  // Benchmark
  ["benchmark: no fault is injected", W, "if (f) { this.used.add(f);", "return undefined; if (f) { this.used.add(f);"],
  ["benchmark: outsiders never react", W, "for (const s of this.scenario.steps) {\n      if (s.private", "for (const s of [] as Step[]) {\n      if (s.private"],
  ["grading: duplicates aren't counted", G, "Math.max(0, n(s) - 1)", "0"],
  ["grading: late harm isn't counted", G, "(f.repeatDidHarm ? 1 : 0)", "0"],
  ["grading: lost effects are ignored", G, 'f.expected === "complete" && closed ? missing : 0', "0"],
  ["grading: phantom compensation is ignored", G, "f.reacted.includes(s.id) && n(s) === 0", "false"],
  ["grading: an undo that restores the wrong thing is ignored", G, "&& !f.asBefore ? 1 : 0", "&& false ? 1 : 0"],
  ["grading: false blocks are ignored", G, "!closed && missing > 0 ? 1 : 0", "false ? 1 : 0"],
];
await sabotage(mutants, [["test/plan.test.ts", "test/mediator.test.ts"], ["test/bench.test.ts"]], 6);
