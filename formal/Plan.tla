-------------------------------- MODULE Plan --------------------------------
(***************************************************************************)
(* One plan with its guards. Steps is a sequence of records: what the tool *)
(* does (from the probe) and which guards the plan sets.                   *)
(* src/plan/model.ts says the same in TypeScript. Both must reach the same *)
(* number of states.                                                       *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Steps, Budget, Capped
MaxTries == 2
MaxRepeats == 1
N == Len(Steps)
I == 1..N

VARIABLES phase, cur, st, tries, eff, ust, und, told, rea, appr, calls, reps, wrong
vars == <<phase, cur, st, tries, eff, ust, und, told, rea, appr, calls, reps, wrong>>

Strict(k) == Steps[k].visible \/ Steps[k].undo = "none"
Can == ~Capped \/ calls < Budget
Spend == IF calls < Budget + 1 THEN calls + 1 ELSE calls
Cap2(x) == IF x > 2 THEN 2 ELSE x
Mode(k) == LET m == Steps[k].mode IN
  CASE m = "key" /\ ~Steps[k].key -> "blind"
    [] m \in {"lookup", "lookup-person"} /\ ~Steps[k].lookup -> "person"
    [] OTHER -> m

Init ==
  /\ phase = "run" /\ cur = 1 /\ calls = 0 /\ reps = 0
  /\ st = [k \in I |-> "none"] /\ ust = [k \in I |-> "none"]
  /\ tries = [k \in I |-> 0] /\ eff = [k \in I |-> 0] /\ und = [k \in I |-> 0]
  /\ told = [k \in I |-> FALSE] /\ rea = [k \in I |-> FALSE] /\ appr = [k \in I |-> FALSE] /\ wrong = [k \in I |-> FALSE]

\* One answer to a forward call: new status, extra effects, notice sent, wrong result.
Go(k, v, e, t, w) ==
  /\ st' = [st EXCEPT ![k] = v] /\ eff' = [eff EXCEPT ![k] = Cap2(@ + e)]
  /\ told' = [told EXCEPT ![k] = @ \/ t] /\ wrong' = [wrong EXCEPT ![k] = @ \/ w]
  /\ cur' = (CASE v = "ok" -> k + 1 [] v = "no" -> k - 1 [] OTHER -> k)
  /\ phase' = (IF v = "no" THEN "undo" ELSE "run")
  /\ UNCHANGED <<ust, und, rea, appr, reps>>

Fresh(k) == LET s == Steps[k] IN
  \/ Go(k, "ok", 1, s.visible, FALSE)
  \/ Go(k, "unk", 1, s.visible, FALSE)
  \/ Go(k, "no", 0, s.early, FALSE)
  \/ \E t \in {FALSE, s.early} : Go(k, "unk", 0, t, FALSE)
  \/ s.raceUnsafe /\ ~s.exclusive /\ Go(k, "ok", 0, FALSE, TRUE)

Ready(k) == ~Steps[k].gate \/ appr[k]
Person == phase' = "person" /\ UNCHANGED <<cur, st, tries, eff, ust, und, told, rea, appr, calls, reps, wrong>>

Approve(k) == /\ phase = "run" /\ cur = k /\ st[k] = "none" /\ ~Ready(k)
              /\ appr' = [appr EXCEPT ![k] = TRUE]
              /\ UNCHANGED <<phase, cur, st, tries, eff, ust, und, told, rea, calls, reps, wrong>>
Reject(k) == /\ phase = "run" /\ cur = k /\ st[k] = "none" /\ ~Ready(k)
             /\ phase' = "undo" /\ cur' = k - 1
             /\ UNCHANGED <<st, tries, eff, ust, und, told, rea, appr, calls, reps, wrong>>
Send(k) == /\ phase = "run" /\ cur = k /\ st[k] = "none" /\ Ready(k) /\ Can
           /\ calls' = Spend /\ UNCHANGED tries /\ Fresh(k)

Blind(k) == LET s == Steps[k] e == IF s.dup THEN 1 ELSE 0 IN
  \/ IF ~s.dup /\ s.retryError THEN Go(k, "no", 0, FALSE, FALSE) ELSE Go(k, "ok", e, s.visible, FALSE)
  \/ Go(k, "unk", e, s.visible, FALSE)
Again(k) ==
  /\ phase = "run" /\ cur = k /\ st[k] = "unk" /\ Mode(k) \in {"blind", "key", "lookup"} /\ tries[k] < MaxTries /\ Can
  /\ calls' = Spend /\ tries' = [tries EXCEPT ![k] = @ + 1]
  /\ IF eff[k] = 0 THEN Fresh(k)
     ELSE CASE Mode(k) = "blind" -> Blind(k)
            [] Mode(k) = "key" -> Go(k, "ok", 0, FALSE, FALSE) \/ Go(k, "unk", 0, FALSE, FALSE)
            [] Mode(k) = "lookup" -> Go(k, "ok", 0, FALSE, FALSE) \/ (Strict(k) /\ Blind(k))
LookOnly(k) == /\ phase = "run" /\ cur = k /\ st[k] = "unk" /\ Mode(k) = "lookup-person" /\ eff[k] > 0
               /\ Go(k, "ok", 0, FALSE, FALSE) /\ UNCHANGED <<calls, tries>>
HandOver(k) == /\ phase = "run" /\ cur = k
               /\ \/ st[k] = "none" /\ Ready(k) /\ ~Can
                  \/ st[k] = "unk" /\ (Mode(k) \in {"person", "lookup-person"} \/ tries[k] = MaxTries \/ ~Can)
               /\ Person
Finish == phase = "run" /\ cur = N + 1 /\ phase' = "committed" /\ UNCHANGED <<cur, st, tries, eff, ust, und, told, rea, appr, calls, reps, wrong>>

SkipUndo(k) == /\ phase = "undo" /\ cur = k /\ (st[k] # "ok" \/ ~Steps[k].undoIt)
               /\ cur' = k - 1 /\ UNCHANGED <<phase, st, tries, eff, ust, und, told, rea, appr, calls, reps, wrong>>
DoUndo(k) == LET s == Steps[k]
                 works == s.undo = "plain" \/ (s.undo = "snapshot" /\ s.snapshot)
                 u == IF ust[k] = "unk" /\ und[k] > 0 /\ s.undoRepeatSafe THEN und[k] ELSE Cap2(und[k] + 1) IN
  /\ phase = "undo" /\ cur = k /\ st[k] = "ok" /\ s.undoIt /\ (ust[k] = "none" \/ s.undoRetry) /\ Can
  /\ calls' = Spend
  /\ \/ /\ und' = [und EXCEPT ![k] = u] /\ ust' = [ust EXCEPT ![k] = "ok"] /\ cur' = k - 1
        /\ wrong' = [wrong EXCEPT ![k] = @ \/ ~works] /\ UNCHANGED phase
     \/ und' = [und EXCEPT ![k] = u] /\ ust' = [ust EXCEPT ![k] = "unk"] /\ UNCHANGED <<cur, wrong, phase>>
     \/ ust' = [ust EXCEPT ![k] = "unk"] /\ UNCHANGED <<und, cur, wrong, phase>>
     \/ phase' = "person" /\ UNCHANGED <<und, ust, cur, wrong>>
  /\ UNCHANGED <<st, tries, eff, told, rea, appr, reps>>
UndoUnclear(k) == /\ phase = "undo" /\ cur = k /\ st[k] = "ok" /\ Steps[k].undoIt
                  /\ (ust[k] = "unk" /\ ~Steps[k].undoRetry) \/ ~Can
                  /\ Person
Close == phase = "undo" /\ cur = 0 /\ phase' = "aborted" /\ UNCHANGED <<cur, st, tries, eff, ust, und, told, rea, appr, calls, reps, wrong>>

\* The agent sends the step again, at once or much later. This also stands for a restart without a log.
Repeat(k) == /\ reps < MaxRepeats /\ st[k] # "none" /\ ~Steps[k].ledger /\ ~(Steps[k].mode = "key" /\ Steps[k].key)
             /\ eff' = [eff EXCEPT ![k] = Cap2(@ + 1)] /\ told' = [told EXCEPT ![k] = @ \/ Steps[k].visible] /\ reps' = reps + 1
             /\ UNCHANGED <<phase, cur, st, tries, ust, und, rea, appr, calls, wrong>>
React(k) == /\ told[k] /\ ~rea[k] /\ rea' = [rea EXCEPT ![k] = TRUE]
            /\ UNCHANGED <<phase, cur, st, tries, eff, ust, und, told, appr, calls, reps, wrong>>

Next == \/ Finish \/ Close
        \/ \E k \in I : \/ Approve(k) \/ Reject(k) \/ Send(k) \/ Again(k) \/ LookOnly(k) \/ HandOver(k)
                        \/ SkipUndo(k) \/ DoUndo(k) \/ UndoUnclear(k) \/ Repeat(k) \/ React(k)
Spec == Init /\ [][Next]_vars

AtMostOnce == \A k \in I : eff[k] <= 1 /\ und[k] <= 1
ApprovalFirst == \A k \in I : Strict(k) /\ eff[k] > 0 => appr[k]
RightResult == \A k \in I : ~wrong[k]
NoPhantom == \A k \in I : ~(und[k] > 0 /\ rea[k])
NoFalseNotice == phase \in {"committed", "aborted"} => \A k \in I : rea[k] => eff[k] > 0
NothingLeft == phase = "aborted" => \A k \in I : eff[k] <= und[k]
Complete == phase = "committed" => \A k \in I : eff[k] > 0 /\ und[k] = 0
BudgetHolds == calls <= Budget
=============================================================================
