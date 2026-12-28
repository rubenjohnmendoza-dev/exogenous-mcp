# 13-ship-before-charge-prompt-news

**Broken rule:** Like 06, but the counterparty can only react while the shipment still stands.

**Invariant violated:** `NoPhantomCompensation`. TLC found it after 24,151 distinct states. The unbroken specification passes with the same limits (76,010 distinct states).

What was changed:

```diff
- Plan  == <<"reserve", "charge", "ship">>
+ Plan  == <<"reserve", "ship", "charge">>
```

```diff
-   /\ f \in Observable /\ eff[i][f] > 0 /\
+   /\ f \in Observable /\ Live(f, i) > 0 /\
```

The counterexample, 22 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-13-ship-before-charge-prompt-news.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"ship", "recall"})` | `pool`: 6 → **3**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: added **recall**<br>`child.c1.scope`: added **ship**<br>`child.c1.budget`: 0 → **3**<br>`child.c1.parent`: none → **orch** |
| 5 | `SpawnByOrchestrator(c2,{"reserve", "charge", "release", "refund"})` | `pool`: 3 → **0**<br>`child.c2.st`: none → **live**<br>`child.c2.scope`: added **charge**<br>`child.c2.scope`: added **refund**<br>`child.c2.scope`: added **release**<br>`child.c2.scope`: added **reserve**<br>`child.c2.budget`: 0 → **3**<br>`child.c2.parent`: none → **orch**<br>`child.c2.may`: FALSE → **TRUE** |
| 6 | `Send(c2,"reserve",o1)` | `reqs`: added **(op: reserve, i: o1)**<br>`spent`: 0 → **1**<br>`child.c2.budget`: 3 → **2** |
| 7 | `Deliver(reserve, o1)` | `resps`: added **(op: reserve, i: o1, val: ok)**<br>`result.o1.reserve`: none → **ok**<br>`eff.o1.reserve`: 0 → **1** |
| 8 | `Receive(reserve, o1, ok)` | `log.o1.reserve`: pending → **done** |
| 9 | `Approve(o1)` | `approved`: added **o1** |
| 10 | `IntendStep(o1,"ship")` | `log.o1.ship`: none → **pending** |
| 11 | `Send(c1,"ship",o1)` | `reqs`: added **(op: ship, i: o1)**<br>`spent`: 1 → **2**<br>`child.c1.budget`: 3 → **2** |
| 12 | `Deliver(ship, o1)` | `resps`: added **(op: ship, i: o1, val: ok)**<br>`result.o1.ship`: none → **ok**<br>`eff.o1.ship`: 0 → **1** |
| 13 | `Receive(ship, o1, ok)` | `log.o1.ship`: pending → **done** |
| 14 | `IntendStep(o1,"charge")` | `log.o1.charge`: none → **pending** |
| 15 | `Send(c2,"charge",o1)` | `reqs`: added **(op: charge, i: o1)**<br>`spent`: 2 → **3**<br>`child.c2.budget`: 2 → **1** |
| 16 | `Deliver(charge, o1)` | `resps`: added **(op: charge, i: o1, val: no)**<br>`result.o1.charge`: none → **no** |
| 17 | `Receive(charge, o1, no)` | `log.o1.charge`: pending → **failed** |
| 18 | `StartCompensation(o1)` | `saga.o1`: running → **compensating** |
| 19 | `IntendUndo(o1,"ship")` | `log.o1.recall`: none → **pending** |
| 20 | `Send(c1,"recall",o1)` | `reqs`: added **(op: recall, i: o1)**<br>`spent`: 3 → **4**<br>`child.c1.budget`: 2 → **1** |
| 21 | `React("ship",o1)` | `reacted`: added **<ship, o1>** |
| 22 | `Deliver(recall, o1)` | `resps`: added **(op: recall, i: o1, val: ok)**<br>`result.o1.recall`: none → **ok**<br>`eff.o1.recall`: 0 → **1** |
