------------------------ MODULE ReservationLifetime -------------------------
(* One in-memory key, two independently scoped pending operations. A buffered
   SSR frame may arrive before the route binds its resource. Time is abstract:
   Collect is allowed whenever the entry is otherwise idle. No model of TTL.
   history is a ghost counter. The implementation compares only token and
   base. Collection may drop the payload even while a reservation is live. *)
EXTENDS Naturals

CONSTANT ProtectPending
Owners == {"A", "B"}
Pending == {"reserved", "buffered", "bound", "ready"}
VARIABLES stage, base, token, held, changes, rotated,
          history, observed, stale, denied
vars == <<stage, base, token, held, changes, rotated,
          history, observed, stale, denied>>
Live == {r \in Owners : stage[r] \in Pending}
Init ==
  /\ stage = [r \in Owners |-> "idle"]
  /\ base = [r \in Owners |-> 0] /\ observed = base
  /\ token = 0 /\ history = 0 /\ changes = 0
  /\ held = FALSE /\ rotated = FALSE /\ stale = FALSE /\ denied = FALSE

Reserve(r) ==
  /\ stage[r] = "idle"
  /\ stage' = [stage EXCEPT ![r] = "reserved"]
  /\ base' = [base EXCEPT ![r] = token]
  /\ observed' = [observed EXCEPT ![r] = history]
  /\ UNCHANGED <<token, held, changes, rotated, history, stale, denied>>

Advance(r, next) ==
  /\ IF stage[r] = "reserved" THEN next \in {"bound", "buffered"}
     ELSE stage[r] \in {"bound", "buffered"} /\ next = "ready"
  /\ stage' = [stage EXCEPT ![r] = next]
  /\ UNCHANGED <<base, token, held, changes, rotated, history, observed, stale, denied>>

\* A set and an adoption both replace the value. A revocation leaves no value.
Change(keep) ==
  /\ changes < 2
  /\ changes' = changes + 1 /\ history' = history + 1
  /\ token' = token + 1 /\ held' = keep
  /\ UNCHANGED <<stage, base, rotated, observed, stale, denied>>

Collect ==
  /\ held \/ (token # 0 /\ (~ProtectPending \/ Live = {}))
  /\ held' = FALSE
  /\ token' = IF ProtectPending /\ Live # {} THEN token ELSE 0
  /\ UNCHANGED <<stage, base, changes, rotated, history, observed, stale, denied>>

Publish(r) ==
  /\ stage[r] = "ready"
  /\ stage' = [stage EXCEPT ![r] = "done"]
  /\ IF base[r] = token
     THEN /\ token' = token + 1 /\ history' = history + 1 /\ held' = TRUE
          /\ stale' = (stale \/ observed[r] # history)
          /\ UNCHANGED denied
     ELSE /\ denied' = (denied \/ observed[r] = history)
          /\ UNCHANGED <<token, history, held, stale>>
  /\ UNCHANGED <<base, changes, rotated, observed>>

Cancel(r) ==
  /\ r \in Live
  /\ stage' = [stage EXCEPT ![r] = "done"]
  /\ UNCHANGED <<base, token, held, changes, rotated, history, observed, stale, denied>>

Rotate ==
  /\ ~rotated /\ rotated' = TRUE
  /\ stage' = [r \in Owners |-> IF r \in Live THEN "done" ELSE stage[r]]
  /\ token' = 0 /\ held' = FALSE
  /\ UNCHANGED <<base, changes, history, observed, stale, denied>>

Next ==
  \/ Collect \/ Rotate \/ Change(TRUE) \/ Change(FALSE)
  \/ \E r \in Owners : Reserve(r) \/ (\E next \in Pending : Advance(r, next))
                        \/ Cancel(r) \/ Publish(r)
Spec == Init /\ [][Next]_vars

NoRestoredAuthority == ~stale
UnchangedCanCommit == ~denied
Reclaimable == (Live = {} /\ token # 0) => ENABLED (Collect /\ token' = 0)
=============================================================================
