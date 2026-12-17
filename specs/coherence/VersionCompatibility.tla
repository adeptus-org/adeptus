----------------------- MODULE VersionCompatibility -------------------------
(* Two memory keys, one ordinary string from version(), one live scope.
   A client can compare at any instant after observing. The equality tested
   here is the condition for admission, before suspendable preparation.
   Positive integers identify real changes. Zero represents local absence.
   Negative tokens distinguish successive periods of untracked absence.
   Only the oracle uses changes and the history fields of the observations. *)
EXTENDS Integers

CONSTANT AdvanceAbsence
Keys == {"lesson", "other"}
Target == "lesson"
VARIABLES rev, changes, serial, epoch, raw, scoped
vars == <<rev, changes, serial, epoch, raw, scoped>>
Empty == [status |-> "idle", base |-> 0, history |-> 0]
Init ==
  /\ rev = [k \in Keys |-> 0] /\ changes = rev
  /\ serial = 0 /\ epoch = 0 /\ raw = Empty /\ scoped = Empty

Local == rev[Target]
External == IF Local = 0 THEN -epoch ELSE Local

Observe ==
  /\ raw.status = "idle"
  /\ raw' = [status |-> "live", base |-> External, history |-> changes[Target]]
  /\ UNCHANGED <<rev, changes, serial, epoch, scoped>>

Reserve ==
  /\ scoped.status = "idle"
  /\ scoped' = [status |-> "live", base |-> Local, history |-> changes[Target]]
  /\ UNCHANGED <<rev, changes, serial, epoch, raw>>

Release ==
  /\ scoped.status = "live"
  /\ scoped' = [scoped EXCEPT !.status = "closed"]
  /\ UNCHANGED <<rev, changes, serial, epoch, raw>>

Change(k) ==
  /\ serial < 3
  /\ serial' = serial + 1
  /\ rev' = [rev EXCEPT ![k] = serial']
  /\ changes' = [changes EXCEPT ![k] = @ + 1]
  /\ UNCHANGED <<epoch, raw, scoped>>

Forget(k) ==
  /\ rev[k] # 0
  /\ k # Target \/ scoped.status # "live"
  /\ rev' = [rev EXCEPT ![k] = 0]
  /\ epoch' = IF AdvanceAbsence THEN epoch + 1 ELSE epoch
  /\ UNCHANGED <<serial, changes, raw, scoped>>

Next == Observe \/ Reserve \/ Release \/ (\E k \in Keys : Change(k) \/ Forget(k))
Spec == Init /\ [][Next]_vars

RawSafe == (raw.status = "live" /\ raw.base = External) => raw.history = changes[Target]
ScopedExact == scoped.status = "live" =>
  ((scoped.base = Local) <=> (scoped.history = changes[Target]))
HeldExact == (raw.status = "live" /\ Local # 0) =>
  ((raw.base = External) <=> (raw.history = changes[Target]))
\* This stronger promise is deliberately checked separately. A sweep that
\* discards another key can make a raw absence comparison fail closed.
UnrelatedCollectionTransparent ==
  (raw.status = "live" /\ raw.history = 0 /\ changes[Target] = 0) => raw.base = External
=============================================================================
