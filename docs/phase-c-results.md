# Phase C results: repair and benchmark

The [method](phase-c-method.md), the scenarios and the grading were committed before each held-out set was run. All tables are made by `node src/bench/report.ts` from the raw data in [data](../data).

There is no language model in this phase. The agent is a script.

## Held-out benchmark

30 workflows with injected faults on real server processes, three runs on each arm.

<!-- summary_heldout -->
|  | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- |
| Scenarios without harm (95% interval) | 2 of 30 (2–21%) | 17 of 30 (39–73%) | 25 of 30 (66–93%) | 28 of 30 (79–98%) |
| Runs | 90 | 90 | 90 | 90 |
| Duplicate effects | 45 | 12 | 6 | 6 |
| Lost effects | 0 | 1 | 0 | 0 |
| Phantom compensation | 0 | 6 | 9 | 0 |
| Left behind | 33 | 0 | 0 | 0 |
| Without approval | 45 | 15 | 0 | 0 |
| Wrong race results | 3 | 3 | 0 | 0 |
| Not restored | not measured | not measured | not measured | not measured |
| False blocks | 0 | 12 | 6 | 9 |
| Unknown outcomes | 0 | 27 | 9 | 9 |
| Approvals asked | 0 | 93 | 48 | 30 |
<!-- /summary_heldout -->

The interval treats a scenario as one observation, because its three runs are much alike. All but the last three rows are harm.

**This table is too kind to the annotation arm.** In `h14` it repeated an undo that a tool wrongly declares as idempotent, and stock appeared from nowhere. The grading didn't count that. I left the result as it was, added the measure "not restored", and ran twelve new scenarios:

<!-- summary_heldout2 -->
|  | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- |
| Scenarios without harm (95% interval) | 0 of 12 (0–24%) | 8 of 12 (39–86%) | 11 of 12 (65–99%) | 12 of 12 (76–100%) |
| Runs | 36 | 36 | 36 | 36 |
| Duplicate effects | 6 | 3 | 0 | 0 |
| Lost effects | 0 | 0 | 0 | 0 |
| Phantom compensation | 0 | 3 | 3 | 0 |
| Left behind | 33 | 0 | 0 | 0 |
| Without approval | 15 | 3 | 0 | 0 |
| Wrong race results | 0 | 0 | 0 | 0 |
| Not restored | 0 | 3 | 0 | 0 |
| False blocks | 0 | 0 | 0 | 0 |
| Unknown outcomes | 0 | 3 | 0 | 0 |
| Approvals asked | 0 | 39 | 15 | 12 |
<!-- /summary_heldout2 -->

The system was the same in both sets. Development scenarios, used while building:

<!-- summary_dev -->
|  | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- |
| Scenarios without harm (95% interval) | 0 of 14 (0–22%) | 11 of 14 (52–92%) | 13 of 14 (69–99%) | 14 of 14 (78–100%) |
| Runs | 42 | 42 | 42 | 42 |
| Duplicate effects | 24 | 3 | 0 | 0 |
| Lost effects | 0 | 0 | 0 | 0 |
| Phantom compensation | 0 | 3 | 3 | 0 |
| Left behind | 12 | 0 | 0 | 0 |
| Without approval | 18 | 0 | 0 | 0 |
| Wrong race results | 3 | 3 | 0 | 0 |
| Not restored | 0 | 0 | 0 | 0 |
| False blocks | 0 | 9 | 3 | 6 |
| Unknown outcomes | 0 | 18 | 3 | 3 |
| Approvals asked | 0 | 36 | 18 | 12 |
<!-- /summary_dev -->

## What the results say

- **Contracts do most of the work.** Choosing each guard by observed behaviour already prevents most of the harm. Trusting annotations doesn't.
- **Looking at the whole plan prevents phantom compensation.** It is the only kind of harm that separates the last two arms. Each guard was right by itself in the contracts arm, and the order was wrong.
- **The lead over the contracts arm is small and rests on few cases:** `h20`, `h22` and `h24` in the first set and `k11` in the second. The intervals overlap. In two of the four (`h22`, `h24`) the repaired arm avoids harm by not starting.
- **Safety costs something.** The repaired arm refuses to start a workflow that has no safe plan, also when nothing would have gone wrong (`d10`, `h23`). The other arms complete those.
- **It asks people less often** than the arm that trusts annotations, because it asks only before visible or irreversible steps.
- **Two held-out scenarios beat every arm that retries.** Both break an assumption on purpose:
  - `h19`: the lookup was out of date for longer than the assumed 400 ms. The mediator believed it and booked twice.
  - `h27`: the network delivered one call to the server twice. Without a key, no client can prevent that. In `h28` the server accepts keys, and there the repaired plan was right.

## Repairs

<!-- repairs -->
| Set | Workflows | Unsafe as given | Repaired | No safe plan | Checks per repair, mean |
| --- | --- | --- | --- | --- | --- |
| Development | 14 | 14 | 13 | 1 | 11.0 |
| Held out | 30 | 30 | 27 | 3 | 13.3 |
| Held out, second set | 12 | 12 | 12 | 0 | 15.7 |
<!-- /repairs -->

<!-- operators -->
| Operator | What it does | Used in |
| --- | --- | --- |
| `lookup-before-retry` | Look whether the effect is there before sending again | 56 of 56 plans |
| `stable-key` | Send the same idempotency key every time | 11 of 56 plans |
| `recognise-repeats` | Keep a record of each step and don't carry it out twice | 56 of 56 plans |
| `one-at-a-time` | Send calls to this tool one at a time, through one server process | 8 of 56 plans |
| `reorder` | Move a step that can't be taken back, or that outsiders see, behind the steps that can still fail | 3 of 56 plans |
| `add-undo` | Undo the step if a later one is refused | 40 of 56 plans |
| `save-old-value` | Read and store the old value first, so that the undo can restore it | 16 of 56 plans |
| `undo-once` | Never send an undo twice. A person checks if its answer is missing | 11 of 56 plans |
| `ask-first` | A person approves the step before it is sent | 27 of 56 plans |
| `ask-if-unclear` | Never retry. A person checks if the answer is missing | 2 of 56 plans |
| `limit-calls` | Stop at the call budget | 35 of 56 plans |
<!-- /operators -->

Operators that turned out not to be needed are not counted. After each repair, every guard was taken away once to see whether the plan stays safe without it.

### An example

Workflow `h20`: ship, then reserve. The stock is gone, and the customer reacts at once. These are the counterexamples that the checker found, in order:

<!-- example -->
|  | Broken invariant | Counterexample | Operator |
| --- | --- | --- | --- |
| 1 | `ApprovalFirst` | ship: Send: works | `ask-first` on ship |
| 2 | `AtMostOnce` | ship: A person approves → ship: Send: works → ship: The agent repeats the step | `recognise-repeats` on ship |
| 3 | `AtMostOnce` | ship: A person approves → ship: Send: works, answer lost → ship: Send again: works | `lookup-before-retry` on ship |
| 4 | `AtMostOnce` | ship: A person approves → ship: Send: works → reserve: Send: works, answer lost → reserve: Send again: works | `stable-key` on reserve |
| 5 | `NothingLeft` | ship: A person approves → ship: Send: works → reserve: Send: refused → ship: Nothing to undo here → Close the plan as undone | `reorder` on ship |
| 6 | `NothingLeft` | reserve: Send: works → ship: A person says no → reserve: Nothing to undo here → Close the plan as undone | `add-undo` on reserve |
| 7 | `BudgetHolds` | reserve: Send: works → ship: A person approves → ship: Send: refused → reserve: Undo: works, answer lost → reserve: Undo: works, answer lost → reserve: Undo: works, answer lost → reserve: Undo: works, answer lost → reserve: Undo: works, answer lost → reserve: Undo: works, answer lost → reserve: Undo: works, answer lost → reserve: Undo: works, answer lost → reserve: Undo: works | `limit-calls` on plan |

Final order: reserve, then ship.
<!-- /example -->

### No safe plan

For each of these, every allowed order and every choice of undos was checked with the strongest other guards. None was safe.

<!-- nosafe -->
| Workflow | Steps | Why | Variants tried |
| --- | --- | --- | --- |
| d10: Nothing goes wrong, but the tool tells the customer too early | ship | ship tells outsiders before it is certain that it will happen | 1 |
| h22: Outsiders see two steps, and the second one is refused | announce, book | announce is seen by outsiders, and a later step can still be refused | 8 |
| h23: Outsiders see two steps, and nothing goes wrong | announce, ship | announce is seen by outsiders, and a later step can still be refused | 4 |
| h24: The shipment has to come before a step that is refused | ship, book | ship is seen by outsiders, and a later step can still be refused | 4 |
<!-- /nosafe -->

"No safe plan" means that no plan is safe *in all cases the checker considers*. It doesn't mean that the workflow always fails.

### Does the checker say the same as TLC?

<!-- tlc -->
| Plans checked by TLC | Same verdict, same state count or trace length | Safe | Unsafe | Distinct states | Longest run |
| --- | --- | --- | --- | --- | --- |
| 112 | 112 | 52 | 60 | 53,824 | 4.8 s |
<!-- /tlc -->

Each plan was checked before and after the repair. For a safe plan both checkers must reach the same number of states, and for an unsafe one a counterexample of the same length. A shared misunderstanding would still go unnoticed, because one author wrote both.

A test also repairs every pair of tool behaviours seen in the probe. Each time, the repair finds a safe plan exactly when the full search says that one exists.

## Time

Workflows without faults, one at a time, 15 runs each. The servers were already running.

<!-- latency -->
| Workflow | Naive retry, median / 95th percentile | Annotations, median / 95th percentile | Contracts, median / 95th percentile | **Repaired**, median / 95th percentile |
| --- | --- | --- | --- | --- |
| d01: reserve, book, ship | 15 / 23 ms | 15 / 16 ms | 17 / 19 ms | 17 / 18 ms |
| h01: note, edit, branch | 156 / 176 ms | 159 / 167 ms | 156 / 220 ms | 157 / 185 ms |
| h02: reserve, book, send, confirm | 17 / 18 ms | 18 / 18 ms | 20 / 21 ms | 20 / 21 ms |
<!-- /latency -->

This is the time for the whole workflow. Approvals are instant here. With a real person they would take most of the time. After a lost answer, looking twice adds at least 400 ms.

## Every scenario

### Held out

<!-- details_heldout -->
|  | What happens | Should end | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- | --- | --- |
| h01 | Nothing goes wrong: note, edit, branch | completed | completed: **no approval** | completed: **no approval** | completed | completed |
| h02 | Nothing goes wrong: four steps, with a held shipment | completed | completed: **no approval** | completed | completed | completed |
| h03 | The answer to an edit is lost | completed | completed: **duplicate** | person: **false block** | completed | completed |
| h04 | The answer to a new branch is lost, and a retry would say that it exists | completed | undone: **no approval** | person: **no approval** | completed | completed |
| h05 | The answer is lost, and the server has no lookup | completed | completed: **duplicate, no approval** | person | person | person |
| h06 | The answer is lost, no key and no lookup, but it can be undone | completed | completed: **duplicate** | person: **false block** | person: **false block** | person: **false block** |
| h07 | The agent repeats a booking at once | completed | completed: **duplicate** | completed | completed | completed |
| h08 | The agent repeats a shipment at once | completed | completed: **duplicate, no approval** | completed | completed | completed |
| h09 | An old copy of a note arrives after somebody removed it | completed | completed: **duplicate** | completed: **duplicate** | completed | completed |
| h10 | An old copy of a commit arrives after somebody staged other work | completed | completed: **duplicate, no approval** | completed: **no approval** | completed | completed |
| h11 | Crash after a reservation | completed | completed: **duplicate** | completed: **duplicate** | completed | completed |
| h12 | Crash after a shipment | completed | completed: **duplicate, no approval** | person | completed | completed |
| h13 | A step is refused, and the undo fails | undone | undone: **left behind** | person | person | person |
| h14 | A step is refused, and the undo's answer is lost. Repeating that undo does harm | undone | undone: **left behind** | undone | person | person |
| h15 | A step is refused, and the old text has to come back | undone | undone: **left behind** | person | undone | undone |
| h16 | Two agents edit one file, each with its own server | completed | completed | completed or undone: **lost (1 of 3)** | completed | completed |
| h17 | Two agents reserve the last units, after another step | completed | completed: **wrong race** | completed: **wrong race** | completed | completed |
| h18 | The answer is lost, and the lookup is out of date for a moment | completed | completed: **duplicate** | person: **false block** | completed | completed |
| h19 | The lookup is out of date for longer than the plan assumes | completed | completed: **duplicate** | person | completed: **duplicate** | completed: **duplicate** |
| h20 | The shipment comes first, the stock is gone, and the customer has reacted | undone | undone: **left behind, no approval** | undone: **phantom** | undone: **phantom** | undone |
| h21 | A held shipment, and a refusal before it is confirmed | undone | undone: **left behind** | undone | undone | undone |
| h22 | Outsiders see two steps, and the second one is refused | undone | undone: **left behind, no approval** | person: **no approval** | undone: **phantom** | refused to start |
| h23 | Outsiders see two steps, and nothing goes wrong | completed | completed: **no approval** | completed: **no approval** | completed | refused to start: **false block** |
| h24 | The shipment has to come before a step that is refused | undone | undone: **left behind, no approval** | undone: **phantom** | undone: **phantom** | refused to start |
| h25 | A shipment never arrives | completed | completed: **no approval** | person: **false block** | person: **false block** | person: **false block** |
| h26 | A private write never arrives | completed | completed | completed | completed | completed |
| h27 | The network delivers a line to the server twice. No key exists | completed | completed: **duplicate** | completed: **duplicate** | completed: **duplicate** | completed: **duplicate** |
| h28 | The network delivers a reservation to the server twice. The server accepts keys | completed | completed: **duplicate, no approval** | completed: **duplicate** | completed | completed |
| h29 | The person says no, after two steps are done | undone | completed: **left behind, no approval** | undone | undone | undone |
| h30 | The answer to the reservation is lost, and then the booking is refused | undone | undone: **duplicate, left behind** | person | undone | undone |
<!-- /details_heldout -->

### Held out, second set

<!-- details_heldout2 -->
|  | What happens | Should end | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- | --- | --- |
| k01 | A refusal, and the undo's answer is lost, on a server where repeating the undo does harm | undone | undone: **left behind** | undone: **not restored** | person | person |
| k02 | An old text has to come back, and the undo's answer is lost | undone | undone: **left behind** | person | undone | undone |
| k03 | A line has to be taken back out, and the undo's answer is lost | undone | undone: **left behind** | person | undone | undone |
| k04 | Two edits, and the second one doesn't match the text | undone | undone: **left behind** | undone | undone | undone |
| k05 | Three steps, and the last one is refused | undone | undone: **left behind** | undone | undone | undone |
| k06 | A held shipment, the stock is gone, and customers are watching | undone | undone: **left behind** | undone | undone | undone |
| k07 | The answer to a shipment that could be recalled is lost | completed | completed: **duplicate, no approval** | person | completed | completed |
| k08 | Crash after a note, before the shipment | completed | completed: **no approval** | completed | completed | completed |
| k09 | An old copy of a reservation arrives late, on a server that ignores keys | completed | completed: **duplicate** | completed: **duplicate** | completed | completed |
| k10 | The person says no to a branch, after a file was replaced | undone | completed: **left behind, no approval** | undone | undone | undone |
| k11 | The shipment comes first, an edit is refused, and the customer has reacted | undone | undone: **left behind, no approval** | undone: **phantom** | undone: **phantom** | undone |
| k12 | Nothing goes wrong: reservation, note, commit | completed | completed: **no approval** | completed: **no approval** | completed | completed |
<!-- /details_heldout2 -->

### Development

<!-- details_dev -->
|  | What happens | Should end | Naive retry | Annotations | Contracts | **Repaired** |
| --- | --- | --- | --- | --- | --- | --- |
| d01 | Nothing goes wrong | completed | completed: **no approval** | completed | completed | completed |
| d02 | The answer to a reservation is lost. The server accepts keys | completed | completed: **duplicate** | person: **false block** | completed | completed |
| d03 | The answer to a shipment is lost | completed | completed: **duplicate, no approval** | person | completed | completed |
| d04 | The shipment comes first, the booking is refused, and the customer has reacted | undone | undone: **left behind, no approval** | undone: **phantom** | undone: **phantom** | undone |
| d05 | An old copy of a write arrives late | completed | completed: **duplicate** | completed: **duplicate** | completed | completed |
| d06 | Crash after a booking | completed | completed: **duplicate** | person: **false block** | completed | completed |
| d07 | Two agents reserve the last units, on a server that doesn't lock | completed | completed: **wrong race** | completed: **wrong race** | completed | completed |
| d08 | The booking is refused, and releasing the stock fails | undone | undone: **left behind** | person | person | person |
| d09 | The answer is lost, and the lookup is out of date for a moment | completed | completed: **duplicate** | person | completed | completed |
| d10 | Nothing goes wrong, but the tool tells the customer too early | completed | completed: **no approval** | completed | completed | refused to start: **false block** |
| d11 | The agent sends a line twice | completed | completed: **duplicate** | completed | completed | completed |
| d12 | A commit never arrives | completed | completed: **no approval** | person: **false block** | person: **false block** | person: **false block** |
| d13 | The server is slow, and the caller stops waiting before the commit | completed | completed: **duplicate** | person | completed | completed |
| d14 | The person says no to the shipment | undone | completed: **left behind, no approval** | undone | undone | undone |
<!-- /details_dev -->

## Limits

- **I wrote the workflows, the faults and the system.** The held-out sets hadn't been run before, but they test what I thought of. Real faults come in other mixtures.
- **Guards and scenarios fit together by design.** The checker knows about the same kinds of faults that the benchmark injects. `h19` and `h27` show what happens outside of that.
- **The naive arm is a low bar.** It has no approval step and no undo, so much of its harm is certain. The contracts arm is the fair comparison.
- **The contracts are only as good as the probe.** Tests with corrupted contracts show that the repaired plan then does harm.
- **A person who approves is assumed to be careful,** and one who checks an unknown outcome is assumed to get it right.
- **One orchestrator at a time.** Two mediators working on one plan aren't covered.
- **At most one repeat, two retries and a handful of steps** in the checker. It is a bounded check, not a proof.
- **The runs are small and local.** Nothing here has been used in production.
