---------------------------- MODULE CommitLock ----------------------------
(* The commit phase of one cache (packages/adeptus/src/cache/session/CommitLock.ts):
   commits of different keys share it (`shared`), an expiry, or a commit that checks
   what it was built from, holds it alone (`exclusive`).

   Two holders, A and B, each take the phase once, shared or alone, write under it,
   and give it back. While it holds, each may start one child fiber (a storage that
   works in the background, a load forked inside the write), which inherits what its
   parent holds, as Effect's forked fibers inherit their parent's context. The child
   later commits once itself: shared, or alone when what it inherited is a hold
   alone. The child may ask while its parent's hold lasts or after it ended.

   Each step is one synchronous block of the code:
   - Acquire: `phase.withPermits(1)` (shared) or `phase.withPermits(PHASE)` (alone),
     which opens the hold's section (`holding`).
   - Write begins and ends: what runs under the hold.
   - Close: `self` is done, so the section closes (`close`); Release: once every
     fiber that came into it has left (`drained`), the permits are given back.
   - Ask: the child calls `shared` or `exclusive` with the hold it inherited
     (`heldNow`). It comes into that hold if the hold is still open (`within`,
     `enter`), and leaves it once its write is done (`leave`); otherwise it takes the
     phase like any other fiber (`runShared`, `runExclusive`).

   EntersWhileOpen says whether the fix of 2026-12-15 (4e64cea6) is in (it is in the
   code now). Before it, reentry came from the inherited context alone: a child ran
   under its parent's hold whatever had become of it, and the parent gave the phase
   back as soon as its own `self` was done.

   Left out: the turnstile, which orders an expiry before the commits that ask after
   it (it says when a fiber gets the phase, never that two run at once); a shared
   holder that asks to hold it alone (`givenUp`), so a child of a shared holder
   commits shared; interruption, which gives back what was taken as Release does.

   The promises:
   - AloneMeansAlone: no write runs while another hold has the phase alone: every
     running write is under the hold that has it alone, if one does.
   - WritesUnderAHold: every running write is under a hold that still has the phase.

   Run:  everystate specs/CommitLock.tla                                       (the code as it is: passes)
         everystate -config specs/CommitLock_before_inherit.cfg specs/CommitLock.tla  (before the fix: fails AloneMeansAlone)
   Read against adeptus at 4e64cea6. *)
EXTENDS Integers, FiniteSets

CONSTANTS EntersWhileOpen

Holders == {"A", "B"}
Children == {"a", "b"}
Fibers == Holders \cup Children
ParentOf(c) == IF c = "a" THEN "A" ELSE "B"
None == "none"

VARIABLES
  pc,       \* each holder: "idle", "holding", "closing", "done"; each child: "unborn", "started", "asking", "inside", "own", then "insideWrote" or "ownWrote", "done"
  kind,     \* the hold each fiber took itself (holders, and children that take the phase): "shared", "alone", or None
  sharers,  \* the holds that have a share of the phase
  alone,    \* the hold that has the phase alone, or None
  open,     \* each hold's section: open while its `self` runs
  inside,   \* each hold's section: the fibers that came into it and have not left
  under,    \* each fiber's running write: the hold it runs under, or None
  wants     \* each child's commit: "shared" or "alone", once it asks

vars == <<pc, kind, sharers, alone, open, inside, under, wants>>

TypeOK ==
  /\ pc \in [Fibers -> {"idle", "holding", "closing", "done", "unborn", "started", "asking", "inside", "own",
                         "insideWrote", "ownWrote"}]
  /\ kind \in [Fibers -> {"shared", "alone", None}]
  /\ sharers \subseteq Fibers
  /\ alone \in Fibers \cup {None}
  /\ open \in [Fibers -> BOOLEAN]
  /\ inside \in [Fibers -> 0..2]
  /\ under \in [Fibers -> Fibers \cup {None}]
  /\ wants \in [Children -> {"shared", "alone", None}]

Init ==
  /\ pc = [f \in Fibers |-> IF f \in Holders THEN "idle" ELSE "unborn"]
  /\ kind = [f \in Fibers |-> None]
  /\ sharers = {} /\ alone = None
  /\ open = [f \in Fibers |-> FALSE]
  /\ inside = [f \in Fibers |-> 0]
  /\ under = [f \in Fibers |-> None]
  /\ wants = [c \in Children |-> None]

\* `phase.withPermits`: a share while none has it alone, all of it while none has any.
Free(k) == IF k = "shared" THEN alone = None ELSE alone = None /\ sharers = {}
Take(f, k) ==
  /\ sharers' = IF k = "shared" THEN sharers \cup {f} ELSE sharers
  /\ alone' = IF k = "alone" THEN f ELSE alone
  /\ kind' = [kind EXCEPT ![f] = k]
  /\ open' = [open EXCEPT ![f] = TRUE]
GiveBack(f) ==
  /\ sharers' = sharers \ {f}
  /\ alone' = IF alone = f THEN None ELSE alone

\* ---- A holder ----

Acquire(h) ==
  /\ pc[h] = "idle"
  /\ \E k \in {"shared", "alone"} : Free(k) /\ Take(h, k)
  /\ pc' = [pc EXCEPT ![h] = "holding"]
  /\ UNCHANGED <<inside, under, wants>>

\* Effect.fork inside the hold: the child's context holds what its parent holds.
Fork(h, c) ==
  /\ ParentOf(c) = h /\ pc[h] = "holding" /\ pc[c] = "unborn"
  /\ pc' = [pc EXCEPT ![c] = "started"]
  /\ UNCHANGED <<kind, sharers, alone, open, inside, under, wants>>

HolderWrites(h) ==
  /\ pc[h] = "holding" /\ under[h] = None
  /\ under' = [under EXCEPT ![h] = h]
  /\ UNCHANGED <<pc, kind, sharers, alone, open, inside, wants>>

WriteEnds(f) ==
  /\ under[f] # None
  /\ under' = [under EXCEPT ![f] = None]
  /\ UNCHANGED <<pc, kind, sharers, alone, open, inside, wants>>

\* `self` is done: the section closes. Before the fix the permits went back at once.
Close(h) ==
  /\ pc[h] = "holding" /\ under[h] = None
  /\ open' = [open EXCEPT ![h] = FALSE]
  /\ pc' = [pc EXCEPT ![h] = "closing"]
  /\ UNCHANGED <<kind, sharers, alone, inside, under, wants>>

Release(h) ==
  /\ pc[h] = "closing"
  /\ inside[h] = 0
  /\ GiveBack(h)
  /\ pc' = [pc EXCEPT ![h] = "done"]
  /\ UNCHANGED <<kind, open, inside, under, wants>>

\* ---- A child ----

\* `shared(self)` or `exclusive(self)` with the hold it inherited. A child of a shared
\* holder commits shared (asking alone from a share is left out).
Ask(c) ==
  LET p == ParentOf(c) IN
  /\ pc[c] = "started"
  /\ \E w \in IF kind[p] = "alone" THEN {"shared", "alone"} ELSE {"shared"} :
       /\ wants' = [wants EXCEPT ![c] = w]
       /\ IF EntersWhileOpen
          THEN IF open[p]
               \* `within`: comes into the open hold, which now waits for it.
               THEN /\ inside' = [inside EXCEPT ![p] = inside[p] + 1]
                    /\ pc' = [pc EXCEPT ![c] = "inside"]
               \* Closed: it waits like any other fiber.
               ELSE /\ pc' = [pc EXCEPT ![c] = "asking"]
                    /\ UNCHANGED inside
          \* Before: the inherited context alone said it held the phase.
          ELSE /\ pc' = [pc EXCEPT ![c] = "inside"]
               /\ UNCHANGED inside
  /\ UNCHANGED <<kind, sharers, alone, open, under>>

ChildAcquires(c) ==
  /\ pc[c] = "asking"
  /\ Free(wants[c]) /\ Take(c, wants[c])
  /\ pc' = [pc EXCEPT ![c] = "own"]
  /\ UNCHANGED <<inside, under, wants>>

ChildWrites(c) ==
  /\ pc[c] \in {"inside", "own"} /\ under[c] = None
  /\ under' = [under EXCEPT ![c] = IF pc[c] = "inside" THEN ParentOf(c) ELSE c]
  /\ pc' = [pc EXCEPT ![c] = IF pc[c] = "inside" THEN "insideWrote" ELSE "ownWrote"]
  /\ UNCHANGED <<kind, sharers, alone, open, inside, wants>>

\* Its write done: it leaves the hold it came into (`leave`), or gives back its own.
ChildDone(c) ==
  LET p == ParentOf(c) IN
  /\ pc[c] \in {"insideWrote", "ownWrote"} /\ under[c] = None
  /\ IF pc[c] = "insideWrote"
     THEN /\ inside' = [inside EXCEPT ![p] = IF EntersWhileOpen THEN inside[p] - 1 ELSE inside[p]]
          /\ UNCHANGED <<sharers, alone, open>>
     ELSE /\ GiveBack(c)
          /\ open' = [open EXCEPT ![c] = FALSE]
          /\ UNCHANGED inside
  /\ pc' = [pc EXCEPT ![c] = "done"]
  /\ UNCHANGED <<kind, under, wants>>

Next ==
  \/ \E h \in Holders : Acquire(h) \/ HolderWrites(h) \/ Close(h) \/ Release(h)
  \/ \E h \in Holders, c \in Children : Fork(h, c)
  \/ \E c \in Children : Ask(c) \/ ChildAcquires(c) \/ ChildWrites(c) \/ ChildDone(c)
  \/ \E f \in Fibers : WriteEnds(f)

Spec == Init /\ [][Next]_vars

\* ---- The promises ----

Writing == {f \in Fibers : under[f] # None}

AloneMeansAlone == \A f \in Writing : alone = None \/ alone = under[f]

WritesUnderAHold == \A f \in Writing : under[f] \in sharers \cup {alone}
=============================================================================
