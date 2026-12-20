---------------------------- MODULE CheckedUpdate ----------------------------
(* One checked update in an atomic session. Backend failures before an
   acknowledged write. A competing session may replace the base between
   any two steps. No retry of application code. Durability after an unknown
   commit outcome is deliberately outside the model. *)
EXTENDS Naturals

CONSTANT PreserveFailure
VARIABLES phase, version, base, remote, calls, failure, result, wrote, held
vars == <<phase, version, base, remote, calls, failure, result, wrote, held>>

Init ==
  /\ phase = "read" /\ version = 1 /\ base = 1 /\ remote = FALSE
  /\ failure = "none" /\ result = "pending" /\ calls = 0
  /\ wrote = FALSE /\ held = TRUE

Replace ==
  /\ ~remote /\ phase # "done"
  /\ remote' = TRUE /\ version' = version + 1
  /\ UNCHANGED <<phase, base, calls, failure, result, wrote, held>>

Read ==
  /\ phase = "read"
  /\ phase' = "validate" /\ base' = version
  /\ UNCHANGED <<version, remote, calls, failure, result, wrote, held>>

Validate ==
  /\ phase = "validate"
  /\ IF base = version /\ base = 1
     THEN /\ phase' = "transform" /\ UNCHANGED <<held, result>>
     ELSE /\ phase' = "done" /\ result' = "conflict" /\ held' = FALSE
  /\ UNCHANGED <<base, version, remote, calls, failure, wrote>>

Transform ==
  /\ phase = "transform"
  /\ calls' = calls + 1 /\ phase' = "commit"
  /\ UNCHANGED <<version, base, remote, failure, result, wrote, held>>

Commit ==
  /\ phase = "commit"
  /\ phase' = "done" /\ wrote' = (version = base)
  /\ result' = IF wrote' THEN "accepted" ELSE "conflict"
  /\ version' = IF wrote' THEN version + 1 ELSE version
  /\ UNCHANGED <<base, remote, calls, failure, held>>

Fail ==
  /\ phase \in {"read","validate","commit"}
  /\ phase' = "done" /\ failure' = phase
  /\ IF PreserveFailure \/ phase = "commit"
     THEN /\ result' = "storageError" /\ UNCHANGED held
     ELSE /\ result' = "conflict" /\ held' = FALSE
  /\ UNCHANGED <<version, base, remote, calls, wrote>>

Next == Replace \/ Read \/ Validate \/ Transform \/ Commit \/ Fail
Spec == Init /\ [][Next]_vars
TypedFailure == (failure # "none") <=> (result = "storageError")
ValidationFailure == failure = "validate" => result = "storageError"
FailurePreservesBase == failure # "none" => (held /\ ~wrote)
Once == calls <= 1 /\ (failure \in {"read","validate"} => calls = 0)
AccurateOutcome ==
  /\ wrote = (result = "accepted")
  /\ (phase = "done" /\ failure = "none") =>
       IF remote THEN result = "conflict" ELSE (wrote /\ calls = 1)
=============================================================================
