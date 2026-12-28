# Threat model

What can go wrong when an agent works through several tool servers, what this project does about it, and what is left. "Checked" means that the formal model or the plan checker covers it. "Measured" means that it happened on real servers in the [probe](probe-results.md) or the [benchmark](phase-c-results.md).

## Who is trusted

| Part | Trusted? |
|---|---|
| Agent and child agents | No. They may repeat, arrive late, or ask for more than they may have |
| Declared hints of a tool | No. They never make anything less strict |
| Contracts from the probe | Yes, for the versions and arguments that were probed |
| Mediator and its journal | Yes. Anyone who can change them can bypass everything |
| The person | Assumed to be careful and to answer |
| People outside | Can react to what they see, at any time. Nobody can take that back |

## Threats

| Threat | What is done | What is left | Evidence |
|---|---|---|---|
| **Phantom compensation (A8):** an effect is undone after somebody outside has acted on it | The visible step goes last, behind everything that can still be refused. If that isn't possible, the plan isn't started | An outsider who sees something the contracts call private | Checked: `NoPhantom`. Measured: `h20`, `h24`, `k11` |
| **Notice before the commit:** outsiders hear of something that may never happen | No safe plan exists, so the tool isn't used automatically | A tool whose early notice the probe didn't catch | Checked: `NoFalseNotice` |
| **Duplicate after a lost answer** | A stable key if the server honours it. Otherwise look twice, 400 ms apart, then retry. For visible or irreversible steps, "not found" goes to a person | A lookup that is out of date for longer | Checked: `AtMostOnce`. Measured: `h19` fails |
| **Late repeat:** an old copy of a call arrives after somebody else's change | The mediator keeps a record of each step and doesn't carry it out twice | A repeat that doesn't go through the mediator, or comes as a new plan | Measured: all 23 official write tools change something in that case |
| **Double delivery to the server** | A key, if the server accepts one | Everything else. No client can prevent it | Measured: `h27` fails, `h28` works |
| **Stale read** | "Not found" is never proof for a visible or irreversible step | See above | Checked and measured: `h18` |
| **Unreliable undo:** it fails, loses its answer, or does harm when repeated | Undo only what the probe saw being restored exactly. Save the old value first if needed. Never repeat a harmful undo. A person takes over when an undo fails | Effects stay open until the person has acted | Checked: `NothingLeft`, `RightResult`. Measured: `h13`, `h14`, `k01` |
| **Lying or misleading annotation** | Hints aren't read | None known | Measured: `k01`, `h11` for the annotation arm |
| **Conflicting writes** | Calls to a tool that failed a race go one at a time through one process | Writers who go around the mediator | Measured: `edit_file` and `git_merge` in the probe, `h17` |
| **Crash in the middle** | The journal is written before each call. After a restart, a call without an answer counts as unknown | Loss of the journal file | Checked in Phase A. Measured: `d06`, `h11`, `h12`, `k08` |
| **Partition** | An unreachable server is "unknown", never "failed" | Two mediators at once (split brain) aren't covered | Checked in Phase A |
| **Irreversible step without approval** | A person approves every step that is visible or can't be undone | A careless yes. The approval covers the step, and the person sees only what the workflow shows | Checked: `ApprovalFirst` |
| **A child agent takes more rights** | A child gets no tool that its parent lacks, and only a parent with permission has children. Checked before the start and for each request | The gate is a library with tests. The benchmark runs without child agents | Checked: `NoEscalation` |
| **More calls than allowed** | A budget for the plan and for each agent. Spent calls survive a crash | Lookups aren't counted | Checked: `BudgetHolds` |
| **Gaps in the record** | Each call, answer, approval and undo is in the journal, and each event is in a trace with the contract and guards in use | Nobody protects the journal against changes | Checked: `AuditComplete` in Phase A |
| **Errors that look like success** | The adapter for `mcp-server-sqlite` reads its "Database error" text as a refusal | Other servers may do the same. The probe didn't look for it | Measured |

## When it stops

The mediator **doesn't start** if no safe plan exists, if a tool has no contract, or if the agents' rights don't add up. It **hands over to a person** if an outcome stays unknown, an undo fails or can't be repeated, or the budget is used up. The journal then shows what is still open.

This costs work that could have been done. The [results](phase-c-results.md) count it as false blocks.
