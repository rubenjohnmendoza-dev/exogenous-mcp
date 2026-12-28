# 03-server-forgets-keys

**Broken rule:** The server doesn't recognise a repeated key.

**Invariant violated:** `AtMostOnce`. TLC found it after 2,997 distinct states. The unbroken specification passes with the same limits (18,494 distinct states).

What was changed:

```diff
- IF HasKey(r.op) /\ result[r.i][r.op] # "none"
+ IF FALSE
```

The counterexample, 11 states long. The table is made from TLC's output, which is in [the log](../../formal/logs/sabotage-03-server-forgets-keys.log).

| Step | Action | What changed |
|---|---|---|
| 1 | Start | Nothing has happened yet |
| 2 | `Start(o1)` | `saga.o1`: idle → **running** |
| 3 | `IntendStep(o1,"reserve")` | `log.o1.reserve`: none → **pending** |
| 4 | `SpawnByOrchestrator(c1,{"reserve", "charge", "release", "refund"})` | `pool`: 4 → **2**<br>`child.c1.st`: none → **live**<br>`child.c1.scope`: added **charge**<br>`child.c1.scope`: added **refund**<br>`child.c1.scope`: added **release**<br>`child.c1.scope`: added **reserve**<br>`child.c1.budget`: 0 → **2**<br>`child.c1.parent`: none → **orch**<br>`child.c1.may`: FALSE → **TRUE** |
| 5 | `Send(c1,"reserve",o1)` | `reqs`: added **(op: reserve, i: o1)**<br>`spent`: 0 → **1**<br>`child.c1.budget`: 2 → **1** |
| 6 | `Deliver(reserve, o1)` | `resps`: added **(op: reserve, i: o1, val: ok)**<br>`result.o1.reserve`: none → **ok**<br>`eff.o1.reserve`: 0 → **1** |
| 7 | `Receive(reserve, o1, ok)` | `log.o1.reserve`: pending → **done** |
| 8 | `IntendStep(o1,"charge")` | `log.o1.charge`: none → **pending** |
| 9 | `Send(c1,"charge",o1)` | `reqs`: added **(op: charge, i: o1)**<br>`spent`: 1 → **2**<br>`child.c1.budget`: 1 → **0** |
| 10 | `Deliver(charge, o1)` | `resps`: added **(op: charge, i: o1, val: ok)**<br>`result.o1.charge`: none → **ok**<br>`eff.o1.charge`: 0 → **1** |
| 11 | `Deliver(charge, o1)` | `eff.o1.charge`: 1 → **2** |
