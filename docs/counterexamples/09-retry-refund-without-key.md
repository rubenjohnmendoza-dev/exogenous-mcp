# 09-retry-refund-without-key

**Broken rule:** A refund is sent automatically although the server can't deduplicate it.

**Invariant violated:** `AtMostOnce`. TLC found it after 9,530 distinct states. The unbroken specification passes with the same limits (21,534 distinct states).

What was changed:

```diff
-   /\ HasKey(Undo(f))
-   /\ SetLog
+   /\ SetLog
```

The counterexample, 16 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-09-retry-refund-without-key.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"reserve", "charge", "release", "refund"})` | `pool`: 6 → **3**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: {} → **{reserve, charge, release, refund}**<br>`child.c1.budget`: 0 → **3**<br>`child.c1.parent`: none → **orch**<br>`child.c1.may`: FALSE → **TRUE** |
| 5 | `Send(c1,"reserve",o1)` | `reqs`: {} → **{(op: reserve, i: o1)}**<br>`spent`: 0 → **1**<br>`child.c1.budget`: 3 → **2** |
| 6 | `Next` | `resps`: {} → **{(op: reserve, i: o1, val: ok)}**<br>`result.o1.reserve`: none → **ok**<br>`eff.o1.reserve`: 0 → **1** |
| 7 | `Next` | `log.o1.reserve`: pending → **done** |
| 8 | `IntendStep(o1,"charge")` | `log.o1.charge`: none → **pending** |
| 9 | `Send(c1,"charge",o1)` | `reqs`: {(op: reserve, i: o1)} → **{(op: reserve, i: o1), (op: charge, i: o1)}**<br>`spent`: 1 → **2**<br>`child.c1.budget`: 2 → **1** |
| 10 | `Next` | `resps`: {(op: reserve, i: o1, val: ok)} → **{(op: reserve, i: o1, val: ok), (op: charge, i: o1, val: ok)}**<br>`result.o1.charge`: none → **ok**<br>`eff.o1.charge`: 0 → **1** |
| 11 | `Next` | `log.o1.charge`: pending → **done** |
| 12 | `Reject(o1)` | `saga.o1`: running → **compensating** |
| 13 | `IntendUndo(o1,"charge")` | `log.o1.refund`: none → **pending** |
| 14 | `Send(c1,"refund",o1)` | `reqs`: {(op: reserve, i: o1), (op: charge, i: o1)} → **{(op: reserve, i: o1), (op: charge, i: o1), (op: refund, i: o1)}**<br>`spent`: 2 → **3**<br>`child.c1.budget`: 1 → **0** |
| 15 | `Next` | `resps`: {(op: reserve, i: o1, val: ok), (op: charge, i: o1, val: ok)} → **{(op: reserve, i: o1, val: ok), (op: charge, i: o1, val: ok), (op: refund, i: o1, val: ok)}**<br>`result.o1.refund`: none → **ok**<br>`eff.o1.refund`: 0 → **1** |
| 16 | `Next` | `eff.o1.refund`: 1 → **2** |
