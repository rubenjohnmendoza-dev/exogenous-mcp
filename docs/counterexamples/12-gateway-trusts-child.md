# 12-gateway-trusts-child

**Broken rule:** The gateway lets a child send a call that the orchestrator never asked for.

**Invariant violated:** `ApprovalFirst`. TLC found it after 75 distinct states. The unbroken specification passes with the same limits (18,494 distinct states).

What was changed:

```diff
-   /\ log[i][op] \in {"pending", "unknown"} /\ saga[i] \notin Terminal
-   /\ child'
+   /\ child'
```

The counterexample, 4 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-12-gateway-trusts-child.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `SpawnByOrchestrator(c1,{"ship", "recall"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: added **recall**<br>`child.c1.scope`: added **ship**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch** |
| 3 | `Send(c1,"ship",o1)` | `reqs`: added **(op: ship, i: o1)**<br>`spent`: 0 → **1**<br>`child.c1.budget`: 2 → **1** |
| 4 | `Deliver(ship, o1)` | `resps`: added **(op: ship, i: o1, val: ok)**<br>`result.o1.ship`: none → **ok**<br>`eff.o1.ship`: 0 → **1** |
