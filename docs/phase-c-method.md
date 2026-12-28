# Phase C method: repair and benchmark

Committed before the held-out scenarios were run. Changes after that are listed at the end.

## Question

Given what the probe found out about each tool, can a program find out how a workflow goes wrong, repair it, and say honestly when it can't be repaired? And does the repaired workflow do better on real servers with real faults?

## From contract to plan

- A **workflow** is a list of steps, each one a real tool call, with an optional rule about what must come first. A step may say that its data is private.
- Each tool has **capabilities** taken from the probe data by [caps.ts](../src/plan/caps.ts), with the [policies for doubtful rows](probe-results.md#what-the-system-does-with-them). Declared hints are never read.
- A **plan** is the workflow with guards: how to retry, whom to ask, what to undo, and in which order.

## The checker

[model.ts](../src/plan/model.ts) explores every path of one plan, breadth first: lost answers, calls that never arrive, refusals, one repeat by the agent at any time, stale reads, races, failing undos and reactions from outside. It checks eight invariants.

| Invariant | Meaning | In the Phase A model |
|---|---|---|
| `AtMostOnce` | No effect and no undo happens twice | `AtMostOnce` |
| `ApprovalFirst` | Nothing visible or irreversible without a person's yes | `ApprovalFirst` |
| `NothingLeft`, `Complete` | An undone plan leaves nothing, a completed one has everything | `CompensationComplete`, `NoOrphanedReservation` |
| `NoPhantom` | Nothing is undone that outsiders may have reacted to | `NoPhantomCompensation` |
| `NoFalseNotice` | Outsiders aren't told of something that never happens | Not in Phase A |
| `RightResult` | No effect is lost in a race, and an undo restores the right value | Not in Phase A |
| `BudgetHolds` | The number of calls stays within the budget | `CallsWithinBudget` |

Rules about agents (tools, number of calls, who may create whom) don't depend on timing. [delegation.ts](../src/plan/delegation.ts) checks them once before the start and again for each request.

**TLC:** [Plan.tla](../formal/Plan.tla) says the same as model.ts in TLA+. Every plan of every scenario, before and after the repair, is checked by both. That includes the held-out scenarios: their plans were repaired and checked before the benchmark, but not run. They must agree on the verdict, on the exact number of states if the plan is safe, and on the length of the counterexample if it isn't. The Phase A model isn't replaced: it covers child agents, partitions and competing orders in more detail, for one fixed workflow.

## The repair

1. Start with a bare plan: the given order, blind retries, no approval, no undo.
2. Check it. Take the first counterexample.
3. Apply the one operator that answers it.
4. Repeat until the plan is safe or no operator is left.
5. Take every guard away again, one at a time. Drop those that aren't needed.

| Operator | What it does |
|---|---|
| `lookup-before-retry` | Looks whether the effect is there before sending again. If the step is visible or irreversible, "not found" goes to a person |
| `stable-key` | Sends the same key every time. Only if the probe saw that the server honours it, also after a restart and for refusals |
| `recognise-repeats` | Keeps a record and doesn't carry out a step twice |
| `one-at-a-time` | Sends calls through one server process, one after the other |
| `reorder` | Moves the visible or irreversible step behind those that can still fail |
| `add-undo`, `save-old-value`, `undo-once` | Undoes earlier steps, with the old value saved if the undo needs it, and without repeating an undo that does harm |
| `ask-first`, `ask-if-unclear` | A person approves the step, or checks when nobody can know |
| `limit-calls` | Stops at the budget |

**No safe plan** is reported only if two things agree: no operator is left, and a search through every allowed order and every choice of undos, with the strongest setting of all other guards, finds nothing safe. Then the plan isn't started.

## Assumptions

- **A call takes effect and becomes visible to a lookup within 400 ms.** The mediator looks twice, that far apart, before it believes "not found". For visible or irreversible steps it never believes it.
- **The network between mediator and server doesn't deliver a message twice.** The checker doesn't model that. Two scenarios test it anyway.
- **A retry may come late**, for example after a crash. So a tool whose *late* repeat did harm in the probe is never retried blindly, even if a prompt repeat was harmless.
- **All agents go through the same mediator** if a step is marked one-at-a-time.
- **The person answers, and checks properly.**
- The agent repeats at most one step, at most once.

## The benchmark

**Scenarios:** 14 for development and 30 held out, in [scenarios.ts](../src/bench/scenarios.ts). All data is invented. The servers are real processes: the official ones from Phase B and the mocks. The held-out workflows use other combinations of tools and faults. The same person (an AI model) wrote both sets, so "held out" means not run before, not written by somebody else.

**Faults:** answer lost after the effect, call that never arrives, commit after the caller gave up, repeat at once, late repeat after somebody else's change, double delivery to the server, crash after an effect, failing undo, lost answer of an undo, conflicting call by another agent, stale read, and outsiders who react at once.

**Arms:** the same mediator runs all four. Only the guards differ.

| Arm | What it knows | What it does |
|---|---|---|
| Naive retry | Nothing | Sends again up to twice. Keeps no record. No approval, no undo |
| Annotations | The hints that tools declare | Retries if `idempotentHint` is true, otherwise asks a person. Asks before `destructiveHint` steps. Undoes when a step is refused. Keeps a record |
| Contracts | The probed contracts | Chooses the best guard for each step by itself. Doesn't look at the plan as a whole and never changes the order |
| Repaired | The probed contracts | The plan from the repair. Isn't started if no safe plan exists |

Each scenario runs three times on each arm. There is **no language model** in this benchmark. The agent is a script, so there are no tokens to report.

One server problem is handled the same way for all arms: `mcp-server-sqlite` reports failed queries as ordinary text ("Database error: ..."). The adapter treats that as a refusal.

## Grading

[grade.ts](../src/bench/grade.ts) counts what is really there at the end, read from the servers' data and not from their answers.

| Measure | Counted when |
|---|---|
| Duplicate effect | An effect is there more than once, or a late repeat changed something |
| Lost effect | A wanted effect is missing, and the plan ended as completed or undone without telling a person |
| Phantom compensation | An outsider reacted to something that isn't there at the end |
| Left behind | The plan should have been undone and says that it was, but an effect still stands |
| Without approval | A visible or irreversible effect happened without a person's yes |
| Not restored | Added later, see [changes](#changes) |
| Wrong race result | Both agents were told "done", and one result is wrong |
| False block | It could have been completed, but the plan stopped, asked or didn't start, and something is missing |
| Unknown outcome | A person was asked to find out whether something had happened |

All but the last two are **harm**. A false block is a cost. A run can have several.

## Order of work

1. Checker, repair, mediator, tests and sabotage checks, using only the development scenarios.
2. This file, the scenarios and the grading are committed.
3. The held-out set runs once. If the system is changed because of it, new scenarios are added, and both results are reported.

## Changes

1. **After the first held-out run, a measure was added.** In scenario `h14` the annotation arm repeated an undo that does harm when repeated, and units appeared from nowhere. The grading only counted the plan's own effects, so it called that run free of harm. The new measure is **not restored**: the plan says that it was undone and none of its effects stand, but the data isn't what it was before.
2. **The first held-out result stays as it was graded,** without that measure. Twelve new scenarios (`heldout2`) were written and committed together with the new measure, and then run once. The system itself was not changed.
