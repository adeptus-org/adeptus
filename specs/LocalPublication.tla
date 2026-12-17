-------------------------- MODULE LocalPublication --------------------------
(* One session in cache/session/Publication.ts. A and B each prepare a change
   that requires a batch. S and T write independent keys. S and A are siblings
   started by the same codec. Model one request per fiber in all queue orders,
   including cancellation before publication. The queue abstracts batch admission
   ahead of subsequent writers. No action waits on a codec or on another key while
   holding permits. Storage eventually returns, and separate sessions are out
   of scope. A terminal self-loop lets deadlock checking detect a stuck queue. *)
EXTENDS Sequences, FiniteSets
CONSTANTS Inherit, Split
Batch == {"A", "B"}
Direct == {"S", "T"}
Fibers == Batch \cup Direct
VARIABLES pc, queue, value, projection
vars == <<pc, queue, value, projection>>
Active == {f \in Fibers : pc[f] \in {"writing", "published"}}

Init ==
  /\ pc = [f \in Fibers |-> "preparing"]
  /\ queue = <<>>
  /\ value = "old" /\ projection = "old"

Request(f) ==
  /\ pc[f] = "preparing"
  /\ pc' = [pc EXCEPT ![f] = "waiting"]
  /\ queue' = Append(queue, f)
  /\ UNCHANGED <<value, projection>>

Cancel(f) ==
  /\ pc[f] = "waiting"
  /\ pc' = [pc EXCEPT ![f] = "done"]
  /\ queue' = SelectSeq(queue, LAMBDA item: item # f)
  /\ UNCHANGED <<value, projection>>

Enter(f) ==
  /\ pc[f] = "waiting" /\ Head(queue) = f
  /\ \/ Active = {}
     \/ (f \in Direct /\ Active \subseteq Direct)
     \/ (Inherit /\ f = "A" /\ Active = {"S"})
  /\ pc' = [pc EXCEPT ![f] = "writing"]
  /\ queue' = Tail(queue)
  /\ UNCHANGED <<value, projection>>

Publish(f) ==
  /\ pc[f] = "writing"
  /\ pc' = [pc EXCEPT ![f] = "published"]
  /\ value' = IF f \in Batch THEN f ELSE value
  /\ projection' = IF f \in Batch /\ ~Split THEN "retired" ELSE projection
  /\ UNCHANGED queue

Finish(f) ==
  /\ pc[f] = "published"
  /\ pc' = [pc EXCEPT ![f] = "done"]
  /\ projection' = IF f \in Batch THEN "retired" ELSE projection
  /\ UNCHANGED <<queue, value>>

Done == \A f \in Fibers : pc[f] = "done"
Next ==
  \/ \E f \in Fibers : Request(f) \/ Cancel(f) \/ Enter(f) \/ Publish(f) \/ Finish(f)
  \/ Done /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars
ExclusiveBatch == Active \subseteq Direct \/ Cardinality(Active) = 1
Consistent == value = "old" \/ projection = "retired"
Progress == Done \/ Active # {} \/ (\E f \in Fibers : pc[f] = "preparing")
            \/ (queue # <<>> /\ pc[Head(queue)] = "waiting")
=============================================================================
