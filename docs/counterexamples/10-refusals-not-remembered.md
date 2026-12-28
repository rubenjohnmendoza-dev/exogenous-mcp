# 10-refusals-not-remembered

**Broken rule:** The server forgets a refusal, so a late copy of the request can still work.

**Invariant violated:** `NoOrphanedReservation`. TLC found it after 1,580 distinct states. The unbroken specification passes with the same limits (18,494 distinct states).

What was changed:

```diff
- /\ result' = [result EXCEPT ![r.i][r.op] = "no"] /\ Answer(r, "no") /\ UNCHANGED eff
+ /\ Answer(r, "no") /\ UNCHANGED <<result, eff>>
```

The counterexample, 10 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-10-refusals-not-remembered.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"reserve", "charge", "release", "refund"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: added **charge**<br>`child.c1.scope`: added **refund**<br>`child.c1.scope`: added **release**<br>`child.c1.scope`: added **reserve**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch**<br>`child.c1.may`: FALSE → **TRUE** |
| 5 | `Send(c1,"reserve",o1)` | `reqs`: added **(op: reserve, i: o1)**<br>`spent`: 0 → **1**<br>`child.c1.budget`: 2 → **1** |
| 6 | `Deliver(reserve, o1)` | `resps`: added **(op: reserve, i: o1, val: no)** |
| 7 | `Receive(reserve, o1, no)` | `log.o1.reserve`: pending → **failed** |
| 8 | `StartCompensation(o1)` | `saga.o1`: running → **compensating** |
| 9 | `Abort(o1)` | `saga.o1`: compensating → **aborted** |
| 10 | `Deliver(reserve, o1)` | `resps`: added **(op: reserve, i: o1, val: ok)**<br>`result.o1.reserve`: none → **ok**<br>`eff.o1.reserve`: 0 → **1** |
