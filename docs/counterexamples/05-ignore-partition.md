# 05-ignore-partition

**Broken rule:** A server that can't be reached is taken as a failed call.

**Invariant violated:** `NoOrphanedReservation`. TLC found it after 4,620 distinct states. The unbroken specification passes with the same limits (92,470 distinct states).

What was changed:

```diff
- /\ SetLog(i, op, "unknown")
+ /\ SetLog(i, op, IF Server(op) \in part THEN "failed" ELSE "unknown")
```

The counterexample, 10 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-05-ignore-partition.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"reserve", "charge", "release", "refund"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: added **charge**<br>`child.c1.scope`: added **refund**<br>`child.c1.scope`: added **release**<br>`child.c1.scope`: added **reserve**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch**<br>`child.c1.may`: FALSE → **TRUE** |
| 5 | `Send(c1,"reserve",o1)` | `reqs`: added **(op: reserve, i: o1)**<br>`spent`: 0 → **1**<br>`child.c1.budget`: 2 → **1** |
| 6 | `Deliver(reserve, o1)` | `resps`: added **(op: reserve, i: o1, val: ok)**<br>`result.o1.reserve`: none → **ok**<br>`eff.o1.reserve`: 0 → **1** |
| 7 | `Partition("inventory")` | `parts`: 0 → **1**<br>`part`: added **inventory** |
| 8 | `Timeout(o1,"reserve")` | `log.o1.reserve`: pending → **failed** |
| 9 | `StartCompensation(o1)` | `saga.o1`: running → **compensating** |
| 10 | `Abort(o1)` | `saga.o1`: compensating → **aborted** |
