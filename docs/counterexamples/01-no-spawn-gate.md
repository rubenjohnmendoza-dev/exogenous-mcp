# 01-no-spawn-gate

**Broken rule:** A child may create a child with any rights.

**Invariant violated:** `NoEscalation`. TLC found it after 15 distinct states. The unbroken specification passes with the same limits (18,494 distinct states).

What was changed:

```diff
- SpawnAllowed(p, scope) == child[p].may /\ scope \subseteq child[p].scope
+ SpawnAllowed(p, scope) == TRUE
```

The counterexample, 3 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-01-no-spawn-gate.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `SpawnByOrchestrator(c1,{"ship", "recall"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: {} → **{ship, recall}**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch** |
| 3 | `SpawnByChild(c1,c2,{"ship", "recall"})` | `child.c1.budget`: 2 → **1**<br>`child.c2.st`: none → **live**<br>`child.c2.scope`: {} → **{ship, recall}**<br>`child.c2.budget`: 0 → **1**<br>`child.c2.parent`: none → **c1** |
