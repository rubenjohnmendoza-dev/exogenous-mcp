# 07-budget-returned-on-death

**Broken rule:** The full grant of a dead child goes back to the pool.

**Invariant violated:** `BudgetHolds`. TLC found it after 95 distinct states. The unbroken specification passes with the same limits (70,902 distinct states).

What was changed:

```diff
-   /\ child' = [child EXCEPT ![c].st = "dead", ![c].budget = 0]
-   /\ UNCHANGED <<saga, log, approved, up, pool, spent,
+   /\ child' = [child EXCEPT ![c].st = "dead", ![c].budget = 0]
+   /\ pool' = pool + Grant
+   /\ UNCHANGED <<saga, log, approved, up, spent,
```

The counterexample, 4 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-07-budget-returned-on-death.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `SpawnByOrchestrator(c1,{"reserve", "charge", "release", "refund"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: {} → **{reserve, charge, release, refund}**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch**<br>`child.c1.may`: FALSE → **TRUE** |
| 3 | `SpawnByChild(c1,c2,{"reserve", "release"})` | `child.c1.budget`: 2 → **1**<br>`child.c2.st`: none → **live**<br>`child.c2.scope`: {} → **{reserve, release}**<br>`child.c2.budget`: 0 → **1**<br>`child.c2.parent`: none → **c1** |
| 4 | `ChildDies(c1)` | `pool`: 2 → **4**<br>`child.c1.st`: live → **dead**<br>`child.c1.budget`: 1 → **0** |
