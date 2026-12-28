/** Who may do what. A child never gets more tools or calls than its parent has, and only a parent with permission has children.
 *  These are NoEscalation and BudgetHolds of formal/Orchestration.tla, checked before a plan starts and again for every request. */
export interface Agent { id: string; parent?: string; tools: string[]; calls: number; mayDelegate?: boolean }

export function checkDelegation(agents: Agent[], budget: number, maxAgents: number): string[] {
  const out: string[] = [], by = new Map(agents.map((a) => [a.id, a]));
  if (by.size !== agents.length) out.push("two agents have the same name");
  if (agents.length > maxAgents) out.push(`${agents.length} agents, but only ${maxAgents} are allowed`);
  for (const a of agents) {
    if (!Number.isInteger(a.calls) || a.calls < 0) out.push(`${a.id} has no valid number of calls`);
    if (a.parent === undefined) continue;
    const p = by.get(a.parent);
    if (!p) { out.push(`${a.id} has an unknown parent`); continue; }
    if (!p.mayDelegate) out.push(`${p.id} may not create agents`);
    for (const t of a.tools) if (!p.tools.includes(t)) out.push(`${a.id} may use ${t}, but its parent ${p.id} may not`);
  }
  // What a parent hands out is no longer its own.
  const given = (id?: string) => agents.filter((a) => a.parent === id).reduce((n, a) => n + a.calls, 0);
  if (given() > budget) out.push(`the agents may make ${given()} calls, but the budget is ${budget}`);
  for (const a of agents) if (given(a.id) > a.calls) out.push(`${a.id} hands out more calls than it has`);
  return out;
}

export class Gate {
  private readonly agents: Map<string, Agent>; private readonly used = new Map<string, number>();
  constructor(agents: Agent[], budget: number, maxAgents: number) {
    const wrong = checkDelegation(agents, budget, maxAgents);
    if (wrong.length) throw new Error(`Not started: ${wrong.join("; ")}`);
    this.agents = new Map(agents.map((a) => [a.id, a]));
  }
  /** undefined if the call may go out, or the reason why not. */
  refuse(agent: string, tool: string): string | undefined {
    const a = this.agents.get(agent);
    if (!a) return `${agent} is not a known agent`;
    if (!a.tools.includes(tool)) return `${agent} may not use ${tool}`;
    const used = this.used.get(agent) ?? 0, handedOut = [...this.agents.values()].filter((x) => x.parent === agent).reduce((n, x) => n + x.calls, 0);
    if (used + handedOut >= a.calls) return `${agent} has no calls left`;
    this.used.set(agent, used + 1);
    return undefined;
  }
}
