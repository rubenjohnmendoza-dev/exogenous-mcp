# Formal model

**Phase A of this project.** Nothing on this page says that running code is safe. It says what the *design* does, within the limits below. The plans that the code really carries out are checked with a second specification, [Plan.tla](../formal/Plan.tla), in [Phase C](phase-c-results.md#does-the-checker-say-the-same-as-tlc).

- **Specification:** [Orchestration.tla](../formal/Orchestration.tla), written in TLA+
- **Checker:** TLC, the explicit-state model checker from [tlaplus/tlaplus](https://github.com/tlaplus/tlaplus/releases/tag/v1.8.0), release 1.8.0
- **Raw results:** [results.json](../formal/results.json) and [logs](../formal/logs). The tables on this page are filled in from them.

## Run it

[Download TLC](../tools/README.md) first. It needs Java 11 or later, and Python 3.11 or later for the scripts.

```sh
python formal/check.py --quick   # all but the three longest runs, about a minute. Compares with the recorded results
python formal/check.py --only safe-2-delegation   # one of the long runs
python formal/check.py           # everything, about nine minutes on 16 threads. Writes the results again
python formal/report.py --check  # do this page, the results and the logs agree?
```

For each run, the script writes a configuration file and starts TLC like this:

```sh
java -Xmx7g -XX:+UseParallelGC -cp tools/tla2tools.jar tlc2.TLC -workers 14 -noGenerateSpecTE -metadir states Orchestration
```

## What is modelled

An order goes through **reserve, charge, a person's approval, ship**, on three separate MCP servers. Each step can be undone by release, refund and recall. Child agents send the calls. A counterparty outside the system sees some effects and may react.

| Part | In the model |
|---|---|
| Timeout after commit | The orchestrator can stop waiting at any time, whatever the server did |
| Lost, late, repeated and reordered messages | A request stays in the network and can arrive never, late or many times |
| Crash and restart | The orchestrator keeps only its log. Children keep running without it |
| Partition | A server can't be reached until the partition heals |
| Stale reads | A lookup may say "nothing found" after the effect has happened |
| Competing requests | Two orders want the last unit in stock |
| Failing undo | An undo can fail for now, fail for good, or time out |
| Undo without a key | One setting has a payment server that repeats a repeated refund |
| Child agents | Scope, budget, permission to create children. They can die, run out, or ask for too much |
| Outside reaction | The counterparty can react to a visible effect, also when the news arrives after an undo |

## The rules that keep it safe

1. **Write to the log before sending.** A crash can't hide a call that may have gone out.
2. **A timeout means "unknown", never "failed".** The same call is sent again with the same key until there is a clear answer.
3. **"Nothing found" proves nothing.** Only a record that is found counts.
4. **Undo only what is known to have happened.**
5. **The visible step comes last,** after everything that can still fail, and after a person's approval.
6. **An undo without a key is never sent automatically.** A person does it.
7. **When nothing safe is left, a person gets the order.** The log shows what is open.
8. **The gateway passes a call only if** the orchestrator asked for it, the child may make it, and it has budget left.

## Invariants

| Invariant | Meaning |
|---|---|
| `AtMostOnce` | Each effect, undo included, happens at most once per order |
| `NoOrphanedReservation` | An aborted order leaves no reservation, also not through a request that arrives afterwards |
| `ApprovalFirst` | Nothing ships without a person's approval |
| `CompensationComplete` | An aborted order has nothing left standing. A completed order has all its steps and no undo |
| `NoPhantomCompensation` | No effect is undone if the counterparty has reacted to it |
| `NoEscalation` | A child never has more rights than its parent (`ScopeNeverGrows`), and only a parent with permission has children |
| `BudgetHolds` | Calls never exceed the budget (`CallsWithinBudget`), and no budget appears from nowhere |
| `AuditComplete` | Every effect has a log entry from before it happened. The log never says "done" or "failed" when that is wrong |
| `StockHolds` | Never more reservations than stock |
| `OnlyDelegatedCalls` | A call enters the network only from a live child that may make it and pays for it |
| `TypeOK`, no deadlock | Values stay in their ranges, and no order gets stuck without a next step |

"Phantom compensation" is anomaly A8 in [When Tool Calls Succeed but Workflows Fail](https://arxiv.org/abs/2609.15397): the effect is undone, but what an outsider did because of it remains. The paper concludes that the only control is to decide when an effect becomes visible. Rule 5 is that control.

## Results: the unbroken design

All the invariants above were checked in every run.

<!-- safe -->
| Run | Limits | Result | States generated | Distinct states | Depth | Time |
|---|---|---|---|---|---|---|
| [safe-1-faults](../formal/logs/safe-1-faults.log) | 1 order, 2 children, budget 4, 1 crash, 1 partition, explicit message loss | **No error found** | 285,381,185 | 24,102,510 | 40 | 253 s |
| [safe-2-delegation](../formal/logs/safe-2-delegation.log) | 1 order, 3 children, budget 6, 1 crash, 1 partition | **No error found** | 41,319,899 | 4,685,640 | 38 | 77 s |
| [safe-3-contention](../formal/logs/safe-3-contention.log) | 2 orders, 2 children, budget 6, 1 crash, 0 partition | **No error found** | 62,144,199 | 6,372,792 | 46 | 117 s |
| [safe-4-refund-without-key](../formal/logs/safe-4-refund-without-key.log) | 1 order, 2 children, budget 6, 1 crash, 1 partition, refunds have no key | **No error found** | 2,233,021 | 323,010 | 35 | 5 s |
<!-- /safe -->

### Does every order end?

`EveryOrderEnds` says that every order is completed, aborted or handed to a person. It needs assumptions: the orchestrator restarts, partitions heal, the person answers, and a step that stays possible is taken in the end. Delivery is *not* assumed, because the budget runs out and a person takes over.

<!-- liveness -->
| Run | Result | Distinct states | Time |
|---|---|---|---|
| [liveness](../formal/logs/liveness.log) | **No error found** | 438,690 | 26 s |
| [liveness-without-fairness](../formal/logs/liveness-without-fairness.log) | Violated, as expected | 85,651 | 4 s |
<!-- /liveness -->

The second run leaves the assumptions out, to show that the property depends on them. It stops at the first violation, and with several workers that point differs a little each time. A repeat of the whole check on 28 December 2026 gave the same verdict and the same counts for all other runs.

## Results: broken on purpose

Each variant changes one rule in a throwaway copy. TLC then has to find a violation. The control is the unbroken design with the same limits.

<!-- sabotage -->
| Variant | What was broken | Invariant that failed | Steps in the trace | Distinct states searched | Unbroken control |
|---|---|---|---|---|---|
| [01-no-spawn-gate](counterexamples/01-no-spawn-gate.md) | A child may create a child with any rights | `ScopeNeverGrows` | 3 | 16 | Passes |
| [02-no-approval](counterexamples/02-no-approval.md) | The order is shipped without waiting for a person | `ApprovalFirst` | 15 | 4,135 | Passes |
| [03-server-forgets-keys](counterexamples/03-server-forgets-keys.md) | The server doesn't recognise a repeated key | `AtMostOnce` | 11 | 2,997 | Passes |
| [04-skip-compensation](counterexamples/04-skip-compensation.md) | An order is closed as aborted without undoing anything | `NoOrphanedReservation` | 13 | 3,119 | Passes |
| [05-ignore-partition](counterexamples/05-ignore-partition.md) | A server that can't be reached is taken as a failed call | `NoOrphanedReservation` | 10 | 4,620 | Passes |
| [06-ship-before-charge](counterexamples/06-ship-before-charge.md) | The visible step comes before a step that can still fail | `NoPhantomCompensation` | 22 | 24,137 | Passes |
| [07-budget-returned-on-death](counterexamples/07-budget-returned-on-death.md) | The full grant of a dead child goes back to the pool | `CallsWithinBudget` | 12 | 19,738 | Passes |
| [08-trust-stale-lookup](counterexamples/08-trust-stale-lookup.md) | "Nothing found" is taken as proof that nothing happened | `NoOrphanedReservation` | 10 | 1,307 | Passes |
| [09-retry-refund-without-key](counterexamples/09-retry-refund-without-key.md) | A refund is sent automatically although the server can't deduplicate it | `AtMostOnce` | 16 | 9,530 | Passes |
| [10-refusals-not-remembered](counterexamples/10-refusals-not-remembered.md) | The server forgets a refusal, so a late copy of the request can still work | `NoOrphanedReservation` | 10 | 1,580 | Passes |
| [11-restart-forgets-open-calls](counterexamples/11-restart-forgets-open-calls.md) | After a crash, calls without an answer are treated as never sent | `AuditComplete` | 8 | 742 | Passes |
| [12-gateway-trusts-child](counterexamples/12-gateway-trusts-child.md) | The gateway lets a child send a call that the orchestrator never asked for | `ApprovalFirst` | 4 | 75 | Passes |
| [13-ship-before-charge-prompt-news](counterexamples/13-ship-before-charge-prompt-news.md) | Like 06, but the counterparty can only react while the shipment still stands | `NoPhantomCompensation` | 22 | 24,151 | Passes |
<!-- /sabotage -->

Three to read first:

- [06](counterexamples/06-ship-before-charge.md) and [13](counterexamples/13-ship-before-charge-prompt-news.md): the parcel is announced, the charge is refused, and the recall comes after the counterparty has acted. In 13 the news is never late, so the problem isn't only a matter of timing.
- [10](counterexamples/10-refusals-not-remembered.md): a server says "no", the order is closed, and then an old copy of the same request arrives and works. It means that a server's key must also remember refusals. Phase B probes for that. It found the fault in a mock server that has it, and no official tool that takes a key at all.
- [07](counterexamples/07-budget-returned-on-death.md): giving a dead child's budget back looks fair, but nobody knows how much it had already used.

## When no safe order exists

The same check for all six step orders, with two settings for what the counterparty can see:

<!-- orders -->
| Order of steps | Only shipping is visible | Charge and shipping are visible |
|---|---|---|
| reserve > charge > ship | **Safe** | `NoPhantomCompensation` |
| reserve > ship > charge | `NoPhantomCompensation` | `NoPhantomCompensation` |
| charge > reserve > ship | **Safe** | `NoPhantomCompensation` |
| charge > ship > reserve | `NoPhantomCompensation` | `NoPhantomCompensation` |
| ship > reserve > charge | `NoPhantomCompensation` | `NoPhantomCompensation` |
| ship > charge > reserve | `NoPhantomCompensation` | `NoPhantomCompensation` |
<!-- /orders -->

**If the customer can also see and react to the charge, no order of these three steps is safe.** Whichever visible step comes first, the later one can still be refused, and then the first must be undone. Changing the order can't solve that. It would take a different contract, for example a hold that the customer doesn't see.

## Is the model able to fail?

A model that can't reach the interesting situations would pass everything. TLC was asked to show that these can happen in the unbroken design:

<!-- witnesses -->
| TLC reaches a state where... | Found after |
|---|---|
| an order is completed | 3,861 distinct states |
| an order is undone, refund included | 11,103 distinct states |
| an order goes to a person | 57 distinct states |
| the counterparty reacts | 3,184 distinct states |
| an effect happened, but the orchestrator doesn't know | 86 distinct states |
| a child creates a child | 13 distinct states |
| two orders want the last unit, and one loses | 4,405 distinct states |
<!-- /witnesses -->

## Assumptions and limits

- **This is bounded checking, not a proof.** It covers every behaviour within the limits in the table: one or two orders, two or three children, and a few crashes and partitions. Larger cases aren't covered.
- **No run covers everything at once.** Two orders were checked without partitions, for example.
- **One orchestrator.** It can crash and return, but two running at the same time (split brain) isn't modelled.
- **Servers keep their promises.** A server with keys remembers them for ever, refusals included. Variants 03 and 10 show what happens otherwise.
- **An order handed to a person may still have open effects,** such as a reservation. The invariants promise only that the log shows them.
- **The log survives crashes** and nobody tampers with it.
- **Approval is a yes for the order.** The model doesn't check that the person saw the exact amount or address.
- **Time isn't modelled.** There are no deadlines or expiring keys.
- **Message loss** is a step of its own in one run. In the others a lost message is one that never arrives, which allows the same effects.
- **TLC compares fingerprints of states.** Each log gives its estimate of the chance that two states were confused.
- **This model isn't the code.** No tool compares the two. The rules were carried over into the plan checker and the mediator by hand, and Phase C tests those separately.
