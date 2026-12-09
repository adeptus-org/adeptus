---------------------------- MODULE Navigations ----------------------------
(* Who owns the screen: the router's navigations (packages/effect-router/src/core/Router.ts,
   `decide`, `decideAs`, the `commit` decision's `render`) over the browser's
   Navigation API with the native precommit (packages/effect-router/src/navigation/
   Navigation.ts, `makeBrowser`, `makeRunner`).

   Navigations, each started once:
   - First: the document's first screen, decided outside the runner (`first`
     in Router.make), so nothing interrupts it; numbered first.
   - Push(p): a link or `router.navigate` (with a token) to the address p.
     Deferred: decided in the `precommitHandler`, the URL still where it was.
     `decideAs` publishes its `pending` and `origin`, loads, and decides:
     Commit, or Cancel when its load fails at its origin (`failAtOrigin`,
     which clears its own pending and settles its token with the error).
   - Back: a traversal. The browser moves the URL at once, and the handler
     decides it (`runner.start`, `interruptOn(event.signal)`), then draws it.
   - Stop: the user stops the navigation under way (Esc, the stop button).

   One browser navigation is under way at a time (`ongoing`): starting one
   aborts the one before it. Aborting a decision interrupts its fiber
   (`interruptOn`); `decide`'s `onInterrupt` clears its pending and origin,
   and `makeRunner`'s calls `dropped`, which settles its token as aborted.
   `runner.start` also interrupts the decision before it (FiberHandle). A
   screen being drawn is drawn whole: `drawn` is not tied to the signal.

   Drawing (`render`): Claim is the `shown` check (`Ref.modify`), which an
   older navigation fails (its token settled aborted); Publish is the
   `publish` of the screen (inside `renderer.show`), which clears its own
   pending and settles its token. Two gaps are constants:
   - PrecommitGap: the precommit handler's promise has resolved and the
     browser has not committed yet (microtasks): a navigation started there
     aborts this one, whose decision is no longer running.
   - ClaimGap: between Claim and Publish the render awaits `FiberSet.clear`
     (the screen's fibers interrupted) and the renderer (a view transition).
   Fixed says whether the three fixes of 2026-12-06 are in (they are in the
   code now): `resync`, a navigation the router makes itself to the URL's
   address once nothing is being decided and the screen is not the URL's,
   after a navigation ends without drawing (interrupted, cancelled, abandoned);
   `abandon`, told by Navigation.ts when the browser aborts a navigation whose
   precommit had resolved, which releases its pending and settles its token;
   and `draw` publishing only while `shown` is still its own number.
   Left out: emulated mode, the jump-to-anchor resume, `immediate` commits,
   forms and actions, view transitions skipping one another.

   The promises, once nothing is under way (Quiet):
   - RestPendingClear: no link is left showing it loads.
   - RestTokensSettled: every `router.navigate` has its answer.
   - RestScreenIsUrl: the screen is the one of the address in the URL bar.

   Run:  everystate specs/Navigations.tla                                  (the code as it is, both gaps, Back and Stop: passes)
         everystate -config specs/Navigations_before.cfg specs/Navigations.tla           (before the fixes, no gaps: fails RestScreenIsUrl, through Back)
         everystate -config specs/Navigations_before_pushes.cfg specs/Navigations.tla    (before, pushes only, no gaps: passes)
         everystate -config specs/Navigations_before_precommit.cfg specs/Navigations.tla (before, PrecommitGap: fails RestTokensSettled)
         everystate -config specs/Navigations_before_claim.cfg specs/Navigations.tla     (before, ClaimGap: fails RestScreenIsUrl)
   Read against effect-router at f70e42d, and the fixes in the commit after b5fa23f. *)
EXTENDS Integers, FiniteSets

CONSTANTS
  Pushes,        \* the addresses a link or router.navigate goes to
  Home, Prev,    \* the first address, and the entry Back goes to
  WithBack,      \* whether Back is among the navigations
  WithStop,      \* whether the user may press Stop
  PrecommitGap,
  ClaimGap,
  Fixed,
  MaxResyncs,
  NoNav

First == "first"
Back == "back"
Resync == "resync"
Navs == {First} \cup Pushes \cup (IF WithBack THEN {Back} ELSE {}) \cup (IF Fixed THEN {Resync} ELSE {})
Addresses == Pushes \cup {Home, Prev}

Phases == {"idle", "deciding", "decided", "committed", "claimed", "done", "gone"}

VARIABLES
  phase,     \* each navigation's phase
  idOf,      \* its number (`started`), 0 before
  started,   \* the counter
  shown,     \* the `shown` Ref: the number of the last navigation that claimed the screen
  url,       \* the address in the URL bar
  screen,    \* the address of the screen on display (the first one's Loading screen at first)
  pending,   \* state.pending: a navigation, or NoNav
  token,     \* each push's token: "none" (not started), "waiting", "settled"
  ongoing,   \* the browser's navigation under way: a navigation, or NoNav
  stops,     \* Stop pressed so far
  wantSync,  \* a `resyncLater` forked and not run yet
  syncTo,    \* the address the resync navigation draws
  syncs      \* resyncs made so far

vars == <<phase, idOf, started, shown, url, screen, pending, token, ongoing, stops, wantSync, syncTo, syncs>>

Target(n) == CASE n = First -> Home [] n = Back -> Prev [] n = Resync -> syncTo [] OTHER -> n

TypeOK ==
  /\ phase \in [Navs -> Phases]
  /\ idOf \in [Navs -> Nat] /\ started \in Nat /\ shown \in Nat
  /\ url \in Addresses /\ screen \in Addresses /\ syncTo \in Addresses
  /\ pending \in Pushes \cup {NoNav}
  /\ token \in [Pushes -> {"none", "waiting", "settled"}]
  /\ ongoing \in Navs \cup {NoNav}
  /\ wantSync \in BOOLEAN

Init ==
  /\ phase = [n \in Navs |-> IF n = First THEN "deciding" ELSE "idle"]
  /\ idOf = [n \in Navs |-> IF n = First THEN 1 ELSE 0]
  /\ started = 1
  /\ shown = 0
  /\ url = Home
  /\ screen = Home
  /\ pending = NoNav
  /\ token = [p \in Pushes |-> "none"]
  /\ ongoing = NoNav
  /\ stops = 0
  /\ wantSync = FALSE
  /\ syncTo = Home
  /\ syncs = 0

Settle(n) == token' = IF n \in Pushes /\ token[n] = "waiting"
                      THEN [token EXCEPT ![n] = "settled"] ELSE token
Unpend(n) == pending' = IF pending = n THEN NoNav ELSE pending
\* A navigation that ends without drawing asks for a resync (the fix).
Sync == wantSync' = (Fixed \/ wantSync)

\* What a new browser navigation (or Stop) does to the one under way. A
\* decision still running is interrupted: `decide`'s onInterrupt clears its
\* pending, and `dropped` settles its token. A precommit that already resolved
\* (the gap) is never committed: before the fix nothing of it is cleared, its
\* decision having ended; with it, `abandon` does what the interruption does.
\* A screen being drawn is drawn whole.
Live(n) == n # NoNav /\ phase[n] \in {"deciding", "decided"}
Released(n) == n # NoNav /\ (phase[n] = "deciding" \/ (Fixed /\ phase[n] = "decided"))
AbortedPhase == IF Live(ongoing) THEN [phase EXCEPT ![ongoing] = "gone"] ELSE phase
AbortedPending == IF Released(ongoing) /\ pending = ongoing THEN NoNav ELSE pending
AbortedToken == IF Released(ongoing) /\ ongoing \in Pushes /\ token[ongoing] = "waiting"
                THEN [token EXCEPT ![ongoing] = "settled"] ELSE token
AbortedSync == wantSync' = (wantSync \/ (Fixed /\ Live(ongoing)))

Begin(n) ==
  /\ started' = started + 1
  /\ idOf' = [idOf EXCEPT ![n] = started + 1]

\* A link clicked, or router.navigate: the navigate event, intercepted with a
\* precommitHandler that starts the decision in the runner. decideAs publishes
\* its pending before it loads (the awaits before that are short: one step here).
StartPush(p) ==
  /\ phase[p] = "idle"
  /\ Begin(p)
  /\ phase' = [AbortedPhase EXCEPT ![p] = "deciding"]
  /\ pending' = p
  /\ token' = [AbortedToken EXCEPT ![p] = "waiting"]
  /\ ongoing' = p
  /\ AbortedSync
  /\ UNCHANGED <<shown, url, screen, stops, syncTo, syncs>>

\* Back: the URL moves at once; the handler decides it in the runner.
StartBack ==
  /\ WithBack /\ phase[Back] = "idle"
  /\ Begin(Back)
  /\ phase' = [AbortedPhase EXCEPT ![Back] = "deciding"]
  /\ pending' = AbortedPending
  /\ token' = AbortedToken
  /\ url' = Prev
  /\ ongoing' = Back
  /\ AbortedSync
  /\ UNCHANGED <<shown, screen, stops, syncTo, syncs>>

\* Stop: the browser aborts the navigation under way.
Stop ==
  /\ WithStop /\ stops < 1
  /\ ongoing # NoNav
  /\ phase' = AbortedPhase
  /\ pending' = AbortedPending
  /\ token' = AbortedToken
  /\ ongoing' = NoNav
  /\ stops' = stops + 1
  /\ AbortedSync
  /\ UNCHANGED <<idOf, started, shown, url, screen, syncTo, syncs>>

\* `resync`, once its fiber runs: no navigation is being decided or drawn (the
\* first screen is not counted), and the screen is not the URL's: the router
\* decides and draws the URL's address itself, numbered as the newest. Not a
\* browser navigation: nothing aborts it.
RunResync ==
  /\ wantSync
  /\ \A n \in Navs \ {First} : phase[n] \in {"idle", "done", "gone"}
  /\ wantSync' = FALSE
  /\ IF screen # url /\ phase[Resync] \in {"idle", "done"} /\ syncs < MaxResyncs
     THEN /\ Begin(Resync)
          /\ phase' = [phase EXCEPT ![Resync] = "deciding"]
          /\ syncTo' = url
          /\ syncs' = syncs + 1
     ELSE UNCHANGED <<idOf, started, phase, syncTo, syncs>>
  /\ UNCHANGED <<shown, url, screen, pending, token, ongoing, stops>>

\* The decision ends: Commit, or (a push only) Cancel at its origin.
Decide(n) ==
  /\ phase[n] = "deciding"
  /\ \E commit \in IF n \in Pushes THEN BOOLEAN ELSE {TRUE} :
       IF commit THEN
         /\ IF n \in Pushes THEN
              \* The precommit handler resolves; without the gap the browser commits at once.
              IF PrecommitGap
              THEN /\ phase' = [phase EXCEPT ![n] = "decided"]
                   /\ UNCHANGED url
              ELSE /\ phase' = [phase EXCEPT ![n] = "committed"]
                   /\ url' = n
            ELSE /\ phase' = [phase EXCEPT ![n] = "committed"]
                 /\ UNCHANGED url
         /\ UNCHANGED <<pending, token, wantSync>>
       ELSE \* failAtOrigin: the URL stays, the browser is told to cancel.
         /\ phase' = [phase EXCEPT ![n] = "done"]
         /\ Unpend(n)
         /\ Settle(n)
         /\ Sync
         /\ UNCHANGED url
  /\ ongoing' = IF ongoing = n /\ phase'[n] = "done" THEN NoNav ELSE ongoing
  /\ UNCHANGED <<idOf, started, shown, screen, stops, syncTo, syncs>>

\* The browser commits a push whose precommit handler resolved.
BrowserCommit(p) ==
  /\ phase[p] = "decided"
  /\ phase' = [phase EXCEPT ![p] = "committed"]
  /\ url' = p
  /\ UNCHANGED <<idOf, started, shown, screen, pending, token, ongoing, stops, wantSync, syncTo, syncs>>

Drawn(n) ==
  /\ phase' = [phase EXCEPT ![n] = "done"]
  /\ screen' = Target(n)
  /\ Unpend(n)
  /\ Settle(n)

\* render: the `shown` check. An older one than the last to claim is aborted
\* (and, with the fix, lets go of its pending).
Claim(n) ==
  /\ phase[n] = "committed"
  /\ IF idOf[n] < shown
     THEN /\ phase' = [phase EXCEPT ![n] = "done"]
          /\ Settle(n)
          /\ IF Fixed THEN Unpend(n) ELSE UNCHANGED pending
          /\ UNCHANGED <<shown, screen>>
     ELSE /\ shown' = idOf[n]
          /\ IF ClaimGap
             THEN /\ phase' = [phase EXCEPT ![n] = "claimed"]
                  /\ UNCHANGED <<screen, pending, token>>
             ELSE Drawn(n)
  /\ ongoing' = IF ongoing = n /\ phase'[n] = "done" THEN NoNav ELSE ongoing
  /\ UNCHANGED <<idOf, started, url, stops, wantSync, syncTo, syncs>>

\* render: the screen published, after the awaits. With the fix, only while
\* `shown` is still its own number.
Publish(n) ==
  /\ phase[n] = "claimed"
  /\ IF Fixed /\ shown # idOf[n]
     THEN /\ phase' = [phase EXCEPT ![n] = "done"]
          /\ Unpend(n)
          /\ Settle(n)
          /\ UNCHANGED screen
     ELSE Drawn(n)
  /\ ongoing' = IF ongoing = n THEN NoNav ELSE ongoing
  /\ UNCHANGED <<idOf, started, shown, url, stops, wantSync, syncTo, syncs>>

Next ==
  \/ \E p \in Pushes : StartPush(p) \/ BrowserCommit(p)
  \/ StartBack
  \/ Stop
  \/ RunResync
  \/ \E n \in Navs : Decide(n) \/ Claim(n) \/ Publish(n)

Spec == Init /\ [][Next]_vars

\* ---- The promises ----

Quiet == /\ \A n \in Navs : phase[n] \in {"idle", "done", "gone"}
         /\ ~wantSync

RestPendingClear == Quiet => pending = NoNav
RestTokensSettled == Quiet => \A p \in Pushes : token[p] # "waiting"
RestScreenIsUrl == Quiet => screen = url
=============================================================================
