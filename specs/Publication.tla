-------------------------- MODULE Publication --------------------------
(* One mounted level in router/session/Owners.ts and router/resources/Resources.ts,
   based on the refactor over 85504989. A is visible and B has been accepted
   but is still preparing its arguments. A later read C may fail, or succeed
   and prepare independently. Revocation stands for expiry or loss of ownership
   and ends this mount's ability to publish. No further reads after revocation.
   Each preparation completes once. This models publication safety only, leaving
   scheduling, duplicate deliveries, codec failures and storage to runtime tests. *)
CONSTANT SelectOnAnswer
VARIABLES phase, selected, live, pending, shown, invalid
vars == <<phase, selected, live, pending, shown, invalid>>

Init ==
  /\ phase = "idle" /\ selected = "B" /\ live = TRUE
  /\ pending = {"B"} /\ shown = "A" /\ invalid = FALSE

Start ==
  /\ live /\ phase = "idle" /\ phase' = "reading"
  /\ selected' = IF SelectOnAnswer THEN selected ELSE "C"
  /\ UNCHANGED <<live, pending, shown, invalid>>

Fail ==
  /\ live /\ phase = "reading" /\ phase' = "failed"
  /\ UNCHANGED <<selected, live, pending, shown, invalid>>

Accept ==
  /\ live /\ phase = "reading" /\ phase' = "accepted"
  /\ selected' = "C" /\ pending' = pending \cup {"C"}
  /\ UNCHANGED <<live, shown, invalid>>

Revoke ==
  /\ live /\ live' = FALSE
  /\ UNCHANGED <<phase, selected, pending, shown, invalid>>

Finish(answer) ==
  LET publish == live /\ selected = answer IN
  /\ pending' = pending \ {answer}
  /\ shown' = IF publish THEN answer ELSE shown
  /\ invalid' = invalid \/ (publish /\ (~live \/ (answer = "B" /\ phase = "accepted")))
  /\ UNCHANGED <<phase, selected, live>>

Next == Start \/ Fail \/ Accept \/ Revoke \/ (\E answer \in pending : Finish(answer))
Spec == Init /\ [][Next]_vars

OnlyCurrent == ~invalid
CompletedAnswerShown ==
  /\ (live /\ phase # "accepted" /\ "B" \notin pending => shown = "B")
  /\ (live /\ phase = "accepted" /\ "C" \notin pending => shown = "C")
========================================================================
