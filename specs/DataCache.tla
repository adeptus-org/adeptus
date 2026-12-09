---------------------------- MODULE DataCache ----------------------------
(* One key of the Store (packages/effect-router/src/core/Store.ts), its loads in the FiberMap,
   and the actions that change it optimistically (Router.ts, `runAction`).

   The server's value is a count, `srv`: each action applied there adds one,
   as a relative change does (the demo's `favorite` toggles, which is the same
   thing modulo 2). What memory holds is `held.base`; what is shown is the base
   with every pending patch over it, base + |patches|.

   One load at a time per key (FiberMap). A load starts (`Store.read` runs
   `FiberMap.run`, setting `loadedFrom`), reads the server once (the loader's
   request), and lands (`load` after `options.load`: the touched check and the
   write), which is one indivisible step: everything after the network answer
   is synchronous memory work. A forced read joins a load that started after
   the key was last touched and replaces it otherwise; any other read joins
   whatever is in flight. The waiters of a replaced load follow to the new one
   (`awaitLoad`).

   An action: `say("pending")` and `store.patch` (only over a value memory
   holds), its request reaches the server and is applied or refused, then its
   answer comes back: `keep` (the change applied to the base, as a write) and
   then, by what is on screen, `expire` of the key (named by `invalidates`
   and not on screen) or `refreshScreen` (a forced read of what is on screen),
   or neither.

   `Expire` alone is another action's `invalidates` naming this key (or one
   of its tags: a load in flight checks its tags too, so it is the same).

   Left out: tags of other keys, no-store answers, the persisted store and
   versions, `invalidate`, `set`/`update` (keep is the write that matters
   here), freshness times (a key is usable or not).

   The promises:
   - BaseNotAhead: memory never holds a value the server never had.
   - ShownNotAhead: what is shown never counts a change twice: at most the
     server's value plus the patches the server has not applied (yet, or ever).
   - ExpiredIsLoadedAgain: Store.expire, "each is loaded again before it is
     drawn next": a read answered after an expire never gets a value older
     than the server's at that expire.
   - BaseNeverGoesBack (a property): a late answer never overwrites a later one.

   HoldsWhilePatched and ReloadsAfterExpire are the two fixes of 2026-12-06,
   in the code now (`load` in Store.ts). The code also makes what is shown
   stale when it holds an answer back, and starts a load made old in flight
   again at most MAX_RELOADS (3) times; here the clock bounds it.

   Run:  everystate specs/DataCache.tla                                         (the code as it is: passes)
         everystate -config specs/DataCache_before.cfg specs/DataCache.tla          (before the fixes: fails ShownNotAhead)
         everystate -config specs/DataCache_before_expire.cfg specs/DataCache.tla   (before, only ExpiredIsLoadedAgain: fails)
         everystate -config specs/DataCache_before_goesback.cfg specs/DataCache.tla (before, only BaseNeverGoesBack: fails)
   Read against effect-router at f70e42d, and the fixes in the commit after b5fa23f. *)
EXTENDS Integers, FiniteSets

CONSTANTS
  Actions,            \* the actions sent against this key (a double click is two)
  Readers,            \* reads that draw what they get (a navigation, a revalidation)
  MaxClock,           \* bound on the store's clock
  MaxExpires,         \* bound on expires that come from elsewhere
  HoldsWhilePatched,  \* fix 1: a load that lands while a patch is pending is not written
  ReloadsAfterExpire  \* fix 2: a load made old in flight loads again for its waiters

None == -1

VARIABLES
  srv,         \* the server's value: how many actions it applied
  held,        \* what memory holds: [has, base, usable]
  patches,     \* the actions whose patch is shown over the base
  clock,       \* the store's clock (State.clock)
  touched,     \* when the key (or a tag of it) was last written or expired
  load,        \* the one load in the FiberMap: [live, from, read]
  loadedFrom,  \* Entry.loadedFrom
  act,         \* each action's state
  patchedBy,   \* `patched` in runAction
  rd,          \* each reader: [st, val, old]
  expSrv,      \* the server's value at the last expire (None before)
  expires      \* expires from elsewhere so far

vars == <<srv, held, patches, clock, touched, load, loadedFrom, act, patchedBy, rd, expSrv, expires>>

ActStates == {"idle", "sent", "applied", "refused", "done", "failed"}

TypeOK ==
  /\ srv \in Nat
  /\ held \in [has : BOOLEAN, base : Nat, usable : BOOLEAN]
  /\ patches \subseteq Actions
  /\ clock \in Nat /\ touched \in Nat /\ loadedFrom \in Nat
  /\ load \in [live : BOOLEAN, from : Nat, read : Nat \cup {None}]
  /\ act \in [Actions -> ActStates]
  /\ patchedBy \in [Actions -> BOOLEAN]
  /\ rd \in [Readers -> [st : {"idle", "waiting", "got"}, val : Nat \cup {None}, old : BOOLEAN]]
  /\ expSrv \in Nat \cup {None}

Init ==
  /\ srv = 0
  /\ held = [has |-> TRUE, base |-> 0, usable |-> TRUE]   \* the screen's data is held
  /\ patches = {}
  /\ clock = 0 /\ touched = 0 /\ loadedFrom = 0
  /\ load = [live |-> FALSE, from |-> 0, read |-> None]
  /\ act = [a \in Actions |-> "idle"]
  /\ patchedBy = [a \in Actions |-> FALSE]
  /\ rd = [r \in Readers |-> [st |-> "idle", val |-> None, old |-> FALSE]]
  /\ expSrv = None
  /\ expires = 0

\* A reader gets a value, with the pending patches over it (`held.data`, or
\* `compose(patches, data)`); it is "old" if it is older than the server was at
\* the last expire.
Got(b) == LET v == b + Cardinality(patches) IN
  [st |-> "got", val |-> v, old |-> expSrv # None /\ v < expSrv]

Waiting == {r \in Readers : rd[r].st = "waiting"}

DeliverTo(ws, v) == rd' = [r \in Readers |-> IF r \in ws THEN Got(v) ELSE rd[r]]

\* Store.read past the memory check: join the load in flight, or start one
\* (FiberMap.run, which interrupts the one before it; its waiters follow).
StartOrJoin(force) ==
  IF load.live /\ (~force \/ loadedFrom >= touched)
  THEN UNCHANGED <<load, loadedFrom>>
  ELSE /\ load' = [live |-> TRUE, from |-> clock, read |-> None]
       /\ loadedFrom' = clock

\* Store.read, from a navigation, a revalidation, a resource.
Read(r, force) ==
  /\ rd[r].st = "idle"
  /\ IF ~force /\ held.has /\ held.usable
     THEN /\ rd' = [rd EXCEPT ![r] = Got(held.base)]
          /\ UNCHANGED <<load, loadedFrom>>
     ELSE /\ StartOrJoin(force)
          /\ rd' = [rd EXCEPT ![r].st = "waiting"]
  /\ UNCHANGED <<srv, held, patches, clock, touched, act, patchedBy, expSrv, expires>>

\* The loader's request reaches the server.
ServerRead ==
  /\ load.live /\ load.read = None
  /\ load' = [load EXCEPT !.read = srv]
  /\ UNCHANGED <<srv, held, patches, clock, touched, loadedFrom, act, patchedBy, rd, expSrv, expires>>

\* `load` in Store.ts, once `options.load` answered.
Land ==
  /\ load.live /\ load.read # None
  /\ LET v == load.read IN
     IF touched > load.from THEN
       IF held.has /\ held.usable THEN
         \* "Written since: that write is the latest word, and this answer is dropped."
         /\ DeliverTo(Waiting, held.base)
         /\ load' = [load EXCEPT !.live = FALSE]
         /\ UNCHANGED <<held, clock, touched, loadedFrom>>
       ELSE IF ReloadsAfterExpire THEN
         \* Fix 2: made old in flight, it loads again for who waits.
         /\ load' = [live |-> TRUE, from |-> clock, read |-> None]
         /\ loadedFrom' = clock
         /\ UNCHANGED <<rd, held, clock, touched>>
       ELSE
         \* "Made old while in flight: drawn for who waited, never kept as fresh."
         /\ held' = [has |-> TRUE, base |-> v, usable |-> FALSE]
         /\ clock' = clock + 1 /\ touched' = clock + 1
         /\ DeliverTo(Waiting, v)
         /\ load' = [load EXCEPT !.live = FALSE]
         /\ UNCHANGED loadedFrom
     ELSE IF HoldsWhilePatched /\ patches # {} THEN
       \* Fix 1: the server may have applied a pending change already; the answer
       \* is not written over the patches, and the action's own refresh follows.
       /\ DeliverTo(Waiting, held.base)
       /\ load' = [load EXCEPT !.live = FALSE]
       /\ UNCHANGED <<held, clock, touched, loadedFrom>>
     ELSE
       /\ held' = [has |-> TRUE, base |-> v, usable |-> TRUE]
       /\ clock' = clock + 1 /\ touched' = clock + 1
       /\ DeliverTo(Waiting, v)
       /\ load' = [load EXCEPT !.live = FALSE]
       /\ UNCHANGED loadedFrom
  /\ UNCHANGED <<srv, patches, act, patchedBy, expSrv, expires>>

\* runAction: say("pending"), then store.patch, only over a value memory holds.
Send(a) ==
  /\ act[a] = "idle"
  /\ act' = [act EXCEPT ![a] = "sent"]
  /\ patches' = IF held.has THEN patches \cup {a} ELSE patches
  /\ patchedBy' = [patchedBy EXCEPT ![a] = held.has]
  /\ UNCHANGED <<srv, held, clock, touched, load, loadedFrom, rd, expSrv, expires>>

\* The action's request, at the server.
Apply(a) ==
  /\ act[a] = "sent"
  /\ act' = [act EXCEPT ![a] = "applied"]
  /\ srv' = srv + 1
  /\ UNCHANGED <<held, patches, clock, touched, load, loadedFrom, patchedBy, rd, expSrv, expires>>

Refuse(a) ==
  /\ act[a] = "sent"
  /\ act' = [act EXCEPT ![a] = "refused"]
  /\ UNCHANGED <<srv, held, patches, clock, touched, load, loadedFrom, patchedBy, rd, expSrv, expires>>

\* The action's answer: store.keep, then expire what it names off screen, or the
\* forked refreshScreen of what is on screen. `then` says which applies to this key.
Answer(a) ==
  /\ act[a] = "applied"
  /\ act' = [act EXCEPT ![a] = "done"]
  /\ patches' = patches \ {a}
  /\ patchedBy' = [patchedBy EXCEPT ![a] = FALSE]
  \* keep: `made.change(held.base)`, written, which moves the key's clock.
  /\ LET kept == patchedBy[a] /\ held.has
         base1 == IF kept THEN held.base + 1 ELSE held.base
         c1 == IF kept THEN clock + 1 ELSE clock
         t1 == IF kept THEN c1 ELSE touched
     IN \E then \in {"refresh", "expire", "none"} :
          CASE then = "refresh" ->
                 \* refreshScreen: Store.read with force, after the keep.
                 /\ held' = [held EXCEPT !.base = base1]
                 /\ clock' = c1 /\ touched' = t1
                 /\ IF load.live /\ loadedFrom >= t1
                    THEN UNCHANGED <<load, loadedFrom>>
                    ELSE /\ load' = [live |-> TRUE, from |-> c1, read |-> None]
                         /\ loadedFrom' = c1
                 /\ UNCHANGED expSrv
            [] then = "expire" ->
                 /\ held' = [held EXCEPT !.base = base1, !.usable = FALSE]
                 /\ clock' = c1 + 1 /\ touched' = c1 + 1
                 /\ expSrv' = srv
                 /\ UNCHANGED <<load, loadedFrom>>
            [] then = "none" ->
                 /\ held' = [held EXCEPT !.base = base1]
                 /\ clock' = c1 /\ touched' = t1
                 /\ UNCHANGED <<load, loadedFrom, expSrv>>
  /\ UNCHANGED <<srv, rd, expires>>

\* Refused: store.unpatch, this run's patch alone.
Fail(a) ==
  /\ act[a] = "refused"
  /\ act' = [act EXCEPT ![a] = "failed"]
  /\ patches' = patches \ {a}
  /\ patchedBy' = [patchedBy EXCEPT ![a] = FALSE]
  /\ UNCHANGED <<srv, held, clock, touched, load, loadedFrom, rd, expSrv, expires>>

\* Another action's `invalidates` names this key, or a tag of it.
Expire ==
  /\ expires < MaxExpires
  /\ expires' = expires + 1
  /\ held' = [held EXCEPT !.usable = FALSE]
  /\ clock' = clock + 1 /\ touched' = clock + 1
  /\ expSrv' = srv
  /\ UNCHANGED <<srv, patches, load, loadedFrom, act, patchedBy, rd>>

Next ==
  \/ \E r \in Readers, f \in BOOLEAN : Read(r, f)
  \/ ServerRead
  \/ Land
  \/ \E a \in Actions : Send(a) \/ Apply(a) \/ Refuse(a) \/ Answer(a) \/ Fail(a)
  \/ Expire

Spec == Init /\ [][Next]_vars

Bounded == clock <= MaxClock

\* ---- The promises ----

BaseNotAhead == held.has => held.base <= srv

ShownNotAhead ==
  held.has => held.base + Cardinality(patches)
                <= srv + Cardinality({a \in patches : act[a] \in {"sent", "refused"}})

ExpiredIsLoadedAgain == \A r \in Readers : ~rd[r].old

BaseNeverGoesBack == [][held.has /\ held'.has => held'.base >= held.base]_vars
=============================================================================
