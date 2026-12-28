# 11-restart-forgets-open-calls

**Broken rule:** After a crash, calls without an answer are treated as never sent.

**Invariant violated:** `AuditComplete`. TLC found it after 742 distinct states. The unbroken specification passes with the same limits (55,482 distinct states).

What was changed:

```diff
- IF log[i][op] = "pending" THEN "unknown" ELSE
+ IF log[i][op] = "pending" THEN "none" ELSE
```

The counterexample, 8 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-11-restart-forgets-open-calls.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"reserve", "charge", "release", "refund"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: added **charge**<br>`child.c1.scope`: added **refund**<br>`child.c1.scope`: added **release**<br>`child.c1.scope`: added **reserve**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch**<br>`child.c1.may`: FALSE → **TRUE** |
| 5 | `Send(c1,"reserve",o1)` | `reqs`: added **(op: reserve, i: o1)**<br>`spent`: 0 → **1**<br>`child.c1.budget`: 2 → **1** |
| 6 | `Deliver(reserve, o1)` | `resps`: added **(op: reserve, i: o1, val: ok)**<br>`result.o1.reserve`: none → **ok**<br>`eff.o1.reserve`: 0 → **1** |
| 7 | `Crash` | `crashes`: 0 → **1**<br>`up`: TRUE → **FALSE** |
| 8 | `Restart` | `log.o1.reserve`: pending → **none**<br>`up`: FALSE → **TRUE** |
