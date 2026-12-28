# 02-no-approval

**Broken rule:** The order is shipped without waiting for a person.

**Invariant violated:** `ApprovalFirst`. TLC found it after 4,135 distinct states. The unbroken specification passes with the same limits (18,494 distinct states).

What was changed:

```diff
-   /\ op \in NeedsApproval => i \in approved
```

The counterexample, 15 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-02-no-approval.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"ship", "recall"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: {} → **{ship, recall}**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch** |
| 5 | `SpawnByOrchestrator(c2,{"reserve", "charge", "release", "refund"})` | `pool`: 2 → **0**<br>`child.c2.st`: none → **live**<br>`child.c2.scope`: {} → **{reserve, charge, release, refund}**<br>`child.c2.budget`: 0 → **2**<br>`child.c2.parent`: none → **orch**<br>`child.c2.may`: FALSE → **TRUE** |
| 6 | `Send(c2,"reserve",o1)` | `reqs`: {} → **{(op: reserve, i: o1)}**<br>`spent`: 0 → **1**<br>`child.c2.budget`: 2 → **1** |
| 7 | `Next` | `resps`: {} → **{(op: reserve, i: o1, val: ok)}**<br>`result.o1.reserve`: none → **ok**<br>`eff.o1.reserve`: 0 → **1** |
| 8 | `Next` | `log.o1.reserve`: pending → **done** |
| 9 | `IntendStep(o1,"charge")` | `log.o1.charge`: none → **pending** |
| 10 | `Send(c2,"charge",o1)` | `reqs`: {(op: reserve, i: o1)} → **{(op: reserve, i: o1), (op: charge, i: o1)}**<br>`spent`: 1 → **2**<br>`child.c2.budget`: 1 → **0** |
| 11 | `Next` | `resps`: {(op: reserve, i: o1, val: ok)} → **{(op: reserve, i: o1, val: ok), (op: charge, i: o1, val: ok)}**<br>`result.o1.charge`: none → **ok**<br>`eff.o1.charge`: 0 → **1** |
| 12 | `Next` | `log.o1.charge`: pending → **done** |
| 13 | `IntendStep(o1,"ship")` | `log.o1.ship`: none → **pending** |
| 14 | `Send(c1,"ship",o1)` | `reqs`: {(op: reserve, i: o1), (op: charge, i: o1)} → **{(op: ship, i: o1), (op: reserve, i: o1), (op: charge, i: o1)}**<br>`spent`: 2 → **3**<br>`child.c1.budget`: 2 → **1** |
| 15 | `Next` | `resps`: {(op: reserve, i: o1, val: ok), (op: charge, i: o1, val: ok)} → **{(op: ship, i: o1, val: ok), (op: reserve, i: o1, val: ok), (op: charge, i: o1, val: ok)}**<br>`result.o1.ship`: none → **ok**<br>`eff.o1.ship`: 0 → **1** |
