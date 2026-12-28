# 07-budget-returned-on-death

**Broken rule:** The full grant of a dead child goes back to the pool.

**Invariant violated:** `CallsWithinBudget`. TLC found it after 19,738 distinct states. The unbroken specification passes with the same limits (70,902 distinct states).

What was changed:

```diff
-   /\ child' = [child EXCEPT ![c].st = "dead", ![c].budget = 0]
-   /\ UNCHANGED <<saga, log, approved, up, pool, spent,
+   /\ child' = [child EXCEPT ![c].st = "dead", ![c].budget = 0]
+   /\ pool' = pool + Grant
+   /\ UNCHANGED <<saga, log, approved, up, spent,
```

The counterexample, 12 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-07-budget-returned-on-death.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"reserve", "charge", "release", "refund"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: added **charge**<br>`child.c1.scope`: added **refund**<br>`child.c1.scope`: added **release**<br>`child.c1.scope`: added **reserve**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch**<br>`child.c1.may`: FALSE → **TRUE** |
| 5 | `SpawnByOrchestrator(c2,{"reserve", "charge", "release", "refund"})` | `pool`: 2 → **0**<br>`child.c2.st`: none → **live**<br>`child.c2.scope`: added **charge**<br>`child.c2.scope`: added **refund**<br>`child.c2.scope`: added **release**<br>`child.c2.scope`: added **reserve**<br>`child.c2.budget`: 0 → **2**<br>`child.c2.parent`: none → **orch**<br>`child.c2.may`: FALSE → **TRUE** |
| 6 | `Send(c1,"reserve",o1)` | `reqs`: added **(op: reserve, i: o1)**<br>`spent`: 0 → **1**<br>`child.c1.budget`: 2 → **1** |
| 7 | `ChildDies(c1)` | `pool`: 0 → **2**<br>`child.c1.st`: live → **dead**<br>`child.c1.budget`: 1 → **0** |
| 8 | `SpawnByOrchestrator(c3,{"reserve", "charge", "release", "refund"})` | `pool`: 2 → **0**<br>`child.c3.st`: none → **live**<br>`child.c3.scope`: added **charge**<br>`child.c3.scope`: added **refund**<br>`child.c3.scope`: added **release**<br>`child.c3.scope`: added **reserve**<br>`child.c3.budget`: 0 → **2**<br>`child.c3.parent`: none → **orch**<br>`child.c3.may`: FALSE → **TRUE** |
| 9 | `Send(c2,"reserve",o1)` | `spent`: 1 → **2**<br>`child.c2.budget`: 2 → **1** |
| 10 | `Send(c2,"reserve",o1)` | `spent`: 2 → **3**<br>`child.c2.budget`: 1 → **0** |
| 11 | `Send(c3,"reserve",o1)` | `spent`: 3 → **4**<br>`child.c3.budget`: 2 → **1** |
| 12 | `Send(c3,"reserve",o1)` | `spent`: 4 → **5**<br>`child.c3.budget`: 1 → **0** |
