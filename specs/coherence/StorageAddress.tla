---------------------------- MODULE StorageAddress ---------------------------
(* Address comparison on a bounded domain of delimiter-separated components.
   Legacy value keys use no kind prefix. A new namespace must be physically
   isolated from legacy addresses. The proposed address counts the partition
   components and always includes a kind, even for values. *)
EXTENDS Sequences

CONSTANT Structured
Identities == {<<"adeptus">>, <<"adeptus.a">>, <<"adeptus.a", "b">>}
Names == {<<"">>, <<"lesson">>, <<"catalog">>, <<"b", "lesson">>,
          <<"version", "lesson">>, <<"evidence", "lesson">>,
          <<"expiry", "catalog">>, <<"expiries">>, <<"value", "lesson">>}
Records == [partition : Identities, kind : {"value","version","evidence","expiry","family","graph"}, name : Names]
           \cup [partition : Identities, kind : {"expiries"}, name : {<<>>}]
Legacy(r) == r.partition \o (IF r.kind = "value" THEN <<>> ELSE <<r.kind>>) \o r.name
Address(r) ==
  IF Structured THEN <<"v2", Len(r.partition)>> \o r.partition \o <<r.kind>> \o r.name
  ELSE Legacy(r)

\* Enumerate ordered pairs. Writing or deleting the right address must leave
\* the left record untouched. Even a single writer can expose an alias.
VARIABLES left, right
Init == /\ left \in Records /\ right \in Records
Spec == Init /\ [][UNCHANGED <<left,right>>]_<<left,right>>
DisjointAddresses == left # right => Address(left) # Address(right)
LegacyIsolated == Address(left) # Legacy(right)
=============================================================================
