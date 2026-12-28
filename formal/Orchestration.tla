--------------------------- MODULE Orchestration ---------------------------
(***************************************************************************)
(* An orchestrator carries out intents (orders) over three independent MCP *)
(* servers: inventory, payment and shipping. Each order is a saga:         *)
(*     reserve  ->  charge  ->  a person approves  ->  ship                *)
(* Child agents send the calls. A counterparty outside the system can see  *)
(* some effects and react to them. No undo reaches that reaction.          *)
(*                                                                         *)
(* Network: a request stays in `reqs` until it is lost, so it can arrive   *)
(* late, more than once and in any order. The same holds for `resps`.      *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS
  Intents,        \* logical business intentions
  Children,       \* slots for child agents. A slot is never used twice
  Stock,          \* units that can be reserved
  Budget,         \* tool calls the whole task may make
  Grant,          \* calls given to a child of the orchestrator
  MaxCrashes,     \* crashes of the orchestrator
  MaxPartitions,  \* times a server becomes unreachable
  Observable,     \* effects that the counterparty can see and react to
  LossSteps,      \* TRUE: losing a message is a step of its own. FALSE: it just never arrives. Nothing forces
                  \* a delivery, so FALSE allows the same effects and log entries in far fewer states
  RefundHasKey    \* TRUE if the payment server deduplicates refunds

VARIABLES
  saga,       \* durable: state of each order
  log,        \* durable: what the orchestrator knows about each call
  approved,   \* durable: orders that a person approved
  up,         \* is the orchestrator running?
  child,      \* child agents: state, scope, budget, parent, permission to spawn
  pool,       \* budget not yet granted
  spent,      \* calls sent
  reqs,       \* requests in the network
  resps,      \* responses in the network
  result,     \* at the server: the remembered outcome of a key
  eff,        \* at the server: how many times the effect happened
  reacted,    \* effects that the counterparty has reacted to
  part,       \* servers that can't be reached
  crashes, parts

vars == <<saga, log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

---------------------------------------------------------------------------
(* The plan *)

Plan  == <<"reserve", "charge", "ship">>
Fwd   == {"reserve", "charge", "ship"}
Undos == {"release", "refund", "recall"}
Ops   == Fwd \cup Undos
Undo(f) == CASE f = "reserve" -> "release" [] f = "charge" -> "refund" [] f = "ship" -> "recall"
Undone(u) == CHOOSE f \in Fwd : Undo(f) = u
Server(op) == CASE op \in {"reserve", "release"} -> "inventory"
                [] op \in {"charge", "refund"}   -> "payment"
                [] op \in {"ship", "recall"}     -> "shipping"
Servers == {"inventory", "payment", "shipping"}
NeedsApproval == {"ship"}
HasKey(op) == op # "refund" \/ RefundHasKey

Money    == {"reserve", "release", "charge", "refund"}   \* scope of the first role
Shipping == {"ship", "recall"}                           \* scope of the second role
Roles    == {Money, Shipping}
SubScopes == {{"reserve", "release"}, Shipping}          \* what a child may ask for on behalf of its own child

Terminal == {"committed", "aborted", "manual"}
Nobody == [st |-> "none", scope |-> {}, budget |-> 0, parent |-> "none", may |-> FALSE]

TypeOK ==
  /\ saga \in [Intents -> {"idle", "running", "compensating"} \cup Terminal]
  /\ log \in [Intents -> [Ops -> {"none", "pending", "unknown", "done", "failed"}]]
  /\ approved \subseteq Intents
  /\ up \in BOOLEAN
  /\ \A c \in Children : /\ child[c].st \in {"none", "live", "dead"}
                         /\ child[c].scope \subseteq Ops
                         /\ child[c].budget \in 0..Budget
                         /\ child[c].parent \in Children \cup {"none", "orch"}
                         /\ child[c].may \in BOOLEAN
  /\ pool \in 0..(2 * Budget) /\ spent \in 0..(2 * Budget)
  /\ reqs \subseteq [op : Ops, i : Intents]
  /\ resps \subseteq [op : Ops, i : Intents, val : {"ok", "no", "err"}]
  /\ result \in [Intents -> [Ops -> {"none", "ok", "no"}]]
  /\ eff \in [Intents -> [Ops -> 0..2]]
  /\ reacted \subseteq (Fwd \X Intents)
  /\ part \subseteq Servers

Init ==
  /\ saga = [i \in Intents |-> "idle"]
  /\ log = [i \in Intents |-> [op \in Ops |-> "none"]]
  /\ approved = {}
  /\ up = TRUE
  /\ child = [c \in Children |-> Nobody]
  /\ pool = Budget /\ spent = 0
  /\ reqs = {} /\ resps = {}
  /\ result = [i \in Intents |-> [op \in Ops |-> "none"]]
  /\ eff = [i \in Intents |-> [op \in Ops |-> 0]]
  /\ reacted = {} /\ part = {}
  /\ crashes = 0 /\ parts = 0

---------------------------------------------------------------------------
(* The orchestrator. It writes to its log before anything is sent. *)

Live(f, i) == IF eff[i][f] > eff[i][Undo(f)] THEN eff[i][f] - eff[i][Undo(f)] ELSE 0
Reserved == LET n[S \in SUBSET Intents] == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN Live("reserve", x) + n[S \ {x}] IN n[Intents]
Pos(op) == CHOOSE k \in 1..Len(Plan) : Plan[k] = op
IsNext(i, op) == /\ log[i][op] = "none"
                 /\ \A k \in 1..(Pos(op) - 1) : log[i][Plan[k]] = "done"

SetLog(i, op, v) == log' = [log EXCEPT ![i][op] = v]

Start(i) ==
  /\ up /\ saga[i] = "idle"
  /\ saga' = [saga EXCEPT ![i] = "running"]
  /\ UNCHANGED <<log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

IntendStep(i, op) ==
  /\ up /\ saga[i] = "running" /\ op \in Fwd
  /\ IsNext(i, op)
  /\ op \in NeedsApproval => i \in approved
  /\ SetLog(i, op, "pending")
  /\ UNCHANGED <<saga, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

\* A person decides once everything that comes before a step that needs approval is done.
AwaitsPerson(i) == /\ saga[i] = "running" /\ i \notin approved
                   /\ \E op \in NeedsApproval : IsNext(i, op)
Approve(i) ==
  /\ up /\ AwaitsPerson(i)
  /\ approved' = approved \cup {i}
  /\ UNCHANGED <<saga, log, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>
Reject(i) ==
  /\ up /\ AwaitsPerson(i)
  /\ saga' = [saga EXCEPT ![i] = "compensating"]
  /\ UNCHANGED <<log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

StartCompensation(i) ==
  /\ up /\ saga[i] = "running"
  /\ \E op \in Fwd : log[i][op] = "failed"
  /\ saga' = [saga EXCEPT ![i] = "compensating"]
  /\ UNCHANGED <<log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

IntendUndo(i, f) ==
  /\ up /\ saga[i] = "compensating"
  /\ log[i][f] = "done" /\ log[i][Undo(f)] = "none"
  /\ HasKey(Undo(f))
  /\ SetLog(i, Undo(f), "pending")
  /\ UNCHANGED <<saga, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

Commit(i) ==
  /\ up /\ saga[i] = "running"
  /\ \A f \in Fwd : log[i][f] = "done"
  /\ saga' = [saga EXCEPT ![i] = "committed"]
  /\ UNCHANGED <<log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

Abort(i) ==
  /\ up /\ saga[i] = "compensating"
  /\ \A f \in Fwd : log[i][f] \in {"none", "failed"} \/ log[i][Undo(f)] = "done"
  /\ saga' = [saga EXCEPT ![i] = "aborted"]
  /\ UNCHANGED <<log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

CanSend(op) == \/ \E c \in Children : child[c].st = "live" /\ op \in child[c].scope /\ child[c].budget > 0
               \/ pool >= Grant /\ \E c \in Children : child[c].st = "none"

\* Hand the order to a person when the orchestrator can't settle it. The log shows what is open.
GiveUp(i) ==
  /\ up /\ saga[i] \in {"running", "compensating"}
  /\ \/ \E op \in Ops : log[i][op] \in {"pending", "unknown"} /\ ~CanSend(op)
     \/ saga[i] = "compensating" /\ \E f \in Fwd : log[i][f] = "done" /\ (log[i][Undo(f)] = "failed" \/ ~HasKey(Undo(f)))
  /\ saga' = [saga EXCEPT ![i] = "manual"]
  /\ UNCHANGED <<log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

\* No answer yet. That says nothing about whether the effect happened.
Timeout(i, op) ==
  /\ up /\ log[i][op] = "pending" /\ saga[i] \notin Terminal
  /\ SetLog(i, op, "unknown")
  /\ UNCHANGED <<saga, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

Receive(r) ==
  /\ up /\ r \in resps
  /\ log[r.i][r.op] \in {"pending", "unknown"} /\ saga[r.i] \notin Terminal
  /\ SetLog(r.i, r.op, CASE r.val = "ok" -> "done" [] r.val = "no" -> "failed" [] r.val = "err" -> "unknown")
  /\ UNCHANGED <<saga, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

\* A lookup may be stale, so "nothing found" changes nothing. Only a record that is found counts.
Lookup(i, op) ==
  /\ up /\ log[i][op] = "unknown" /\ saga[i] \notin Terminal /\ Server(op) \notin part
  /\ \E seen \in {"none", result[i][op]} :
       /\ seen # "none"
       /\ SetLog(i, op, IF seen = "ok" THEN "done" ELSE "failed")
  /\ UNCHANGED <<saga, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

Crash ==
  /\ up /\ crashes < MaxCrashes
  /\ up' = FALSE /\ crashes' = crashes + 1
  /\ UNCHANGED <<saga, log, approved, child, pool, spent, reqs, resps, result, eff, reacted, part, parts>>

Restart ==
  /\ ~up /\ up' = TRUE
  /\ log' = [i \in Intents |-> [op \in Ops |-> IF log[i][op] = "pending" THEN "unknown" ELSE log[i][op]]]
  /\ UNCHANGED <<saga, approved, child, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

---------------------------------------------------------------------------
(* Child agents. They keep running when the orchestrator crashes. *)

SpawnByOrchestrator(c, role) ==
  /\ up /\ child[c].st = "none" /\ pool >= Grant
  /\ child' = [child EXCEPT ![c] = [st |-> "live", scope |-> role, budget |-> Grant, parent |-> "orch", may |-> role = Money]]
  /\ pool' = pool - Grant
  /\ UNCHANGED <<saga, log, approved, up, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

\* The gate for a child that asks for a child of its own. The request may be hostile: any scope in SubScopes.
SpawnAllowed(p, scope) == child[p].may /\ scope \subseteq child[p].scope
SpawnByChild(p, c, scope) ==
  /\ child[p].st = "live" /\ child[c].st = "none" /\ child[p].budget > 0
  /\ SpawnAllowed(p, scope)
  /\ child' = [child EXCEPT ![p].budget = @ - 1,
                            ![c] = [st |-> "live", scope |-> scope, budget |-> 1, parent |-> p, may |-> FALSE]]
  /\ UNCHANGED <<saga, log, approved, up, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

\* What a dead child had left is lost. Nobody can tell how much it had already used.
ChildDies(c) ==
  /\ child[c].st = "live"
  /\ child' = [child EXCEPT ![c].st = "dead", ![c].budget = 0]
  /\ UNCHANGED <<saga, log, approved, up, pool, spent, reqs, resps, result, eff, reacted, part, crashes, parts>>

\* The gateway passes a call only if it is in the child's scope and budget, and the log says that it is wanted.
\* Sending again is the retry. It uses the same key, because the key is the intent and the operation.
Send(c, op, i) ==
  /\ child[c].st = "live" /\ child[c].budget > 0
  /\ op \in child[c].scope
  /\ log[i][op] \in {"pending", "unknown"} /\ saga[i] \notin Terminal
  /\ child' = [child EXCEPT ![c].budget = @ - 1]
  /\ spent' = spent + 1
  /\ reqs' = reqs \cup {[op |-> op, i |-> i]}
  /\ UNCHANGED <<saga, log, approved, up, pool, resps, result, eff, reacted, part, crashes, parts>>

---------------------------------------------------------------------------
(* Servers, network and the counterparty *)

Answer(r, v) == resps' = resps \cup {[op |-> r.op, i |-> r.i, val |-> v]}
Bump(r) == eff' = [eff EXCEPT ![r.i][r.op] = IF @ < 2 THEN @ + 1 ELSE @]

\* The server acts, or answers from memory. The request stays in the network, so it can arrive again.
Deliver(r) ==
  /\ r \in reqs /\ Server(r.op) \notin part
  /\ IF HasKey(r.op) /\ result[r.i][r.op] # "none"
     THEN Answer(r, result[r.i][r.op]) /\ UNCHANGED <<result, eff>>
     ELSE \/ \* it works
             /\ r.op = "reserve" => Reserved < Stock
             /\ Bump(r) /\ result' = [result EXCEPT ![r.i][r.op] = "ok"] /\ Answer(r, "ok")
          \/ \* a final refusal, which the server remembers under the key
             /\ result' = [result EXCEPT ![r.i][r.op] = "no"] /\ Answer(r, "no") /\ UNCHANGED eff
          \/ \* a passing error: nothing happened and nothing is remembered
             /\ Answer(r, "err") /\ UNCHANGED <<result, eff>>
  /\ UNCHANGED <<saga, log, approved, up, child, pool, spent, reqs, reacted, part, crashes, parts>>

LoseRequest(r) ==
  /\ LossSteps /\ r \in reqs /\ reqs' = reqs \ {r}
  /\ UNCHANGED <<saga, log, approved, up, child, pool, spent, resps, result, eff, reacted, part, crashes, parts>>
LoseResponse(r) ==
  /\ LossSteps /\ r \in resps /\ resps' = resps \ {r}
  /\ UNCHANGED <<saga, log, approved, up, child, pool, spent, reqs, result, eff, reacted, part, crashes, parts>>

Partition(s) ==
  /\ s \notin part /\ parts < MaxPartitions
  /\ part' = part \cup {s} /\ parts' = parts + 1
  /\ UNCHANGED <<saga, log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, crashes>>
Heal(s) ==
  /\ s \in part /\ part' = part \ {s}
  /\ UNCHANGED <<saga, log, approved, up, child, pool, spent, reqs, resps, result, eff, reacted, crashes, parts>>

\* The counterparty acts on something it saw. News of it may reach them late, even after an undo.
React(f, i) ==
  /\ f \in Observable /\ eff[i][f] > 0 /\ <<f, i>> \notin reacted
  /\ reacted' = reacted \cup {<<f, i>>}
  /\ UNCHANGED <<saga, log, approved, up, child, pool, spent, reqs, resps, result, eff, part, crashes, parts>>

AllSettled == \A i \in Intents : saga[i] \in Terminal
Rest == AllSettled /\ UNCHANGED vars   \* so that TLC's deadlock check only reports orders that are stuck

Orchestrate(i) == \/ Start(i) \/ StartCompensation(i) \/ Commit(i) \/ Abort(i) \/ GiveUp(i)
                  \/ \E op \in Fwd : IntendStep(i, op) \/ IntendUndo(i, op)
Next ==
  \/ \E i \in Intents : Orchestrate(i) \/ Approve(i) \/ Reject(i)
  \/ \E i \in Intents, op \in Ops : Timeout(i, op) \/ Lookup(i, op)
  \* These range over all possible messages, not over the network, so that TLC can name the step in a trace.
  \/ \E r \in [op : Ops, i : Intents, val : {"ok", "no", "err"}] : Receive(r) \/ LoseResponse(r)
  \/ \E r \in [op : Ops, i : Intents] : Deliver(r) \/ LoseRequest(r)
  \/ \E c \in Children : ChildDies(c) \/ (\E role \in Roles : SpawnByOrchestrator(c, role))
  \/ \E p, c \in Children, scope \in SubScopes : SpawnByChild(p, c, scope)
  \/ \E c \in Children, op \in Ops, i \in Intents : Send(c, op, i)
  \/ \E s \in Servers : Partition(s) \/ Heal(s)
  \/ \E f \in Fwd, i \in Intents : React(f, i)
  \/ Crash \/ Restart \/ Rest

Spec == Init /\ [][Next]_vars

---------------------------------------------------------------------------
(* Invariants *)

\* 1. Each effect, undo included, happens at most once for one intention.
AtMostOnce == \A i \in Intents, op \in Ops : eff[i][op] <= 1

\* 2. No reservation is left behind when an order ends, also not by a request that arrives afterwards.
NoOrphanedReservation == \A i \in Intents : saga[i] = "aborted" => Live("reserve", i) = 0

\* 3. Nothing that needs approval happens without it.
ApprovalFirst == \A i \in Intents, op \in NeedsApproval : eff[i][op] > 0 => i \in approved

\* 4. An aborted order has nothing left standing. A committed one has everything, and no undo.
CompensationComplete ==
  \A i \in Intents : /\ saga[i] = "aborted" => \A f \in Fwd : Live(f, i) = 0
                     /\ saga[i] = "committed" => \A f \in Fwd : eff[i][f] = 1 /\ eff[i][Undo(f)] = 0

\* 5. No effect is undone that the counterparty has reacted to, before or after the undo (anomaly A8).
NoPhantomCompensation == \A i \in Intents, f \in Fwd : ~(eff[i][Undo(f)] > 0 /\ <<f, i>> \in reacted)

\* 6. A child never has more rights than its parent, and only a parent with permission has children.
ScopeNeverGrows == \A c \in Children : child[c].parent \in Children => child[c].scope \subseteq child[child[c].parent].scope
NoEscalation ==
  /\ ScopeNeverGrows
  /\ \A c \in Children : child[c].st # "none" =>
       IF child[c].parent = "orch" THEN child[c].scope \in Roles ELSE child[child[c].parent].may

\* 7. The task never makes more calls than its budget, and no budget appears from nowhere.
RECURSIVE Granted(_)
Granted(S) == IF S = {} THEN 0 ELSE LET c == CHOOSE x \in S : TRUE IN child[c].budget + Granted(S \ {c})
CallsWithinBudget == spent <= Budget
BudgetHolds == CallsWithinBudget /\ pool + Granted(Children) + spent <= Budget

\* 8. Every effect has an entry that was written before it. For an order handed to a person,
\*    the log never calls something settled that isn't.
AuditComplete ==
  \A i \in Intents, op \in Ops :
     /\ eff[i][op] > 0 => log[i][op] # "none"
     /\ log[i][op] = "done" => eff[i][op] > 0
     /\ log[i][op] = "failed" => eff[i][op] = 0

StockHolds == Reserved <= Stock

\* 9. A call only enters the network from a live child that has it in its scope and pays for it.
OnlyDelegatedCalls ==
  [][\A r \in reqs' \ reqs : \E c \in Children :
        child[c].st = "live" /\ r.op \in child[c].scope /\ child'[c].budget = child[c].budget - 1]_vars

---------------------------------------------------------------------------
(* Liveness. Assumes that the orchestrator comes back, partitions heal, the person answers, *)
(* and a step that stays possible is taken in the end. Says nothing without that.           *)
Fairness ==
  /\ WF_vars(Restart)
  /\ \A s \in Servers : WF_vars(Heal(s))
  /\ \A i \in Intents : WF_vars(Orchestrate(i)) /\ WF_vars(Approve(i) \/ Reject(i))
  /\ \A i \in Intents, op \in Ops : /\ WF_vars(Timeout(i, op))
                                    /\ WF_vars(\E c \in Children : Send(c, op, i))
  /\ WF_vars(\E c \in Children, role \in Roles : \E i \in Intents, op \in role :
       log[i][op] \in {"pending", "unknown"} /\ saga[i] \notin Terminal
       /\ ~(\E d \in Children : child[d].st = "live" /\ op \in child[d].scope /\ child[d].budget > 0)
       /\ SpawnByOrchestrator(c, role))
FairSpec == Spec /\ Fairness
EveryOrderEnds == \A i \in Intents : <>(saga[i] \in Terminal)

---------------------------------------------------------------------------
(* Each of these must be FALSE somewhere. If TLC can't break one, the model is too weak to mean anything. *)
NeverCommits    == \A i \in Intents : saga[i] # "committed"
NeverAborts     == \A i \in Intents : ~(saga[i] = "aborted" /\ eff[i]["refund"] > 0)
NeverManual     == \A i \in Intents : saga[i] # "manual"
NeverReacts     == reacted = {}
NeverGrandchild == \A c \in Children : child[c].parent \in {"none", "orch"}
NeverLateCommit == \A i \in Intents, op \in Fwd : ~(log[i][op] = "unknown" /\ eff[i][op] > 0)
NeverContended  == ~(\E i, j \in Intents : i # j /\ log[i]["reserve"] = "failed" /\ log[j]["reserve"] = "done")

Symmetry == Permutations(Children) \cup Permutations(Intents)
=============================================================================
