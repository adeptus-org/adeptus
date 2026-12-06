---------------------------- MODULE Navigations ----------------------------
(* Who owns the screen: the router's navigations (src/router/core/Router.ts,
   `decide`, `decideAs`, the `commit` decision's `render`) over the browser's
   Navigation API with the native precommit (src/router/navigation/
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
   Left out: emulated mode, the jump-to-anchor resume, `immediate` commits,
   forms and actions, view transitions skipping one another.

   The promises, once nothing is under way (Quiet):
   - RestPendingClear: no link is left showing it loads.
   - RestTokensSettled: every `router.navigate` has its answer.
   - RestScreenIsUrl: the screen is the one of the address in the URL bar.

   Run:  everystate specs/Navigations.tla                       (no gaps: fails RestScreenIsUrl, through Back)
         everystate -config specs/Navigations_pushes.cfg specs/Navigations.tla   (pushes only, no gaps: passes)
         everystate -config specs/Navigations_precommit.cfg specs/Navigations.tla (PrecommitGap: fails RestTokensSettled)
         everystate -config specs/Navigations_claim.cfg specs/Navigations.tla     (ClaimGap: fails RestScreenIsUrl)
   Read against effect-router at f70e42d (branch three-layers). *)
EXTENDS Integers, FiniteSets

CONSTANTS
  Pushes,        \* the addresses a link or router.navigate goes to
  Home, Prev,    \* the first address, and the entry Back goes to
  WithBack,      \* whether Back is among the navigations
  WithStop,      \* whether the user may press Stop
  PrecommitGap,
  ClaimGap,
  NoNav

First == "first"
Back == "back"
Navs == {First} \cup Pushes \cup (IF WithBack THEN {Back} ELSE {})
Target(n) == CASE n = First -> Home [] n = Back -> Prev [] OTHER -> n

Phases == {"idle", "deciding", "decided", "committed", "claimed", "done", "gone"}

VARIABLES
  phase,     \* each navigation's phase
  idOf,      \* its number (`started`), 0 before
  started,   \* the counter
  shown,     \* the `shown` Ref: the number of the last navigation that claimed the screen
  url,       \* the address in the URL bar
  screen,    \* the address of the screen on display
  pending,   \* state.pending: a navigation, or NoNav
  token,     \* each push's token: "none" (not started), "waiting", "settled"
  ongoing,   \* the browser's navigation under way: a navigation, or NoNav
  runner,    \* the decision in the runner's FiberHandle: a navigation, or NoNav
  stops      \* Stop pressed so far

vars == <<phase, idOf, started, shown, url, screen, pending, token, ongoing, runner, stops>>

TypeOK ==
  /\ phase \in [Navs -> Phases]
  /\ idOf \in [Navs -> Nat] /\ started \in Nat /\ shown \in Nat
  /\ url \in Pushes \cup {Home, Prev} /\ screen \in Pushes \cup {Home, Prev, NoNav}
  /\ pending \in Pushes \cup {NoNav}
  /\ token \in [Pushes -> {"none", "waiting", "settled"}]
  /\ ongoing \in Navs \cup {NoNav} /\ runner \in Navs \cup {NoNav}

Init ==
  /\ phase = [n \in Navs |-> IF n = First THEN "deciding" ELSE "idle"]
  /\ idOf = [n \in Navs |-> IF n = First THEN 1 ELSE 0]
  /\ started = 1
  /\ shown = 0
  /\ url = Home
  /\ screen = NoNav           \* nothing drawn before the first screen
  /\ pending = NoNav
  /\ token = [p \in Pushes |-> "none"]
  /\ ongoing = NoNav
  /\ runner = NoNav
  /\ stops = 0

Settle(n) == token' = IF n \in Pushes /\ token[n] = "waiting"
                      THEN [token EXCEPT ![n] = "settled"] ELSE token
Unpend(n) == pending' = IF pending = n THEN NoNav ELSE pending

\* What a new browser navigation (or Stop) does to the one under way. A
\* decision still running is interrupted: `decide`'s onInterrupt clears its
\* pending, and `dropped` settles its token. A precommit that already resolved
\* (the gap) is never committed, and nothing of it is cleared: its decision has
\* ended. A screen being drawn is drawn whole.
Live(n) == n # NoNav /\ phase[n] \in {"deciding", "decided"}
AbortedPhase == IF Live(ongoing) THEN [phase EXCEPT ![ongoing] = "gone"] ELSE phase
AbortedPending == IF ongoing # NoNav /\ phase[ongoing] = "deciding" /\ pending = ongoing
                  THEN NoNav ELSE pending
AbortedToken == IF ongoing \in Pushes /\ phase[ongoing] = "deciding" /\ token[ongoing] = "waiting"
                THEN [token EXCEPT ![ongoing] = "settled"] ELSE token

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
  /\ runner' = p
  /\ UNCHANGED <<shown, url, screen, stops>>

\* Back: the URL moves at once; the handler decides it in the runner.
StartBack ==
  /\ WithBack /\ phase[Back] = "idle"
  /\ Begin(Back)
  /\ phase' = [AbortedPhase EXCEPT ![Back] = "deciding"]
  /\ pending' = AbortedPending
  /\ token' = AbortedToken
  /\ url' = Prev
  /\ ongoing' = Back
  /\ runner' = Back
  /\ UNCHANGED <<shown, screen, stops>>

\* Stop: the browser aborts the navigation under way.
Stop ==
  /\ WithStop /\ stops < 1
  /\ ongoing # NoNav
  /\ phase' = AbortedPhase
  /\ pending' = AbortedPending
  /\ token' = AbortedToken
  /\ ongoing' = NoNav
  /\ runner' = IF runner = ongoing THEN NoNav ELSE runner
  /\ stops' = stops + 1
  /\ UNCHANGED <<idOf, started, shown, url, screen>>

\* The decision ends: Commit, or (a push only) Cancel at its origin.
Decide(n) ==
  /\ phase[n] = "deciding"
  /\ \E commit \in IF n \in Pushes THEN BOOLEAN ELSE {TRUE} :
       IF commit THEN
         IF n \in Pushes THEN
           \* The precommit handler resolves; without the gap the browser commits at once.
           IF PrecommitGap
           THEN /\ phase' = [phase EXCEPT ![n] = "decided"]
                /\ UNCHANGED <<url, pending, token>>
           ELSE /\ phase' = [phase EXCEPT ![n] = "committed"]
                /\ url' = n
                /\ UNCHANGED <<pending, token>>
         ELSE /\ phase' = [phase EXCEPT ![n] = "committed"]
              /\ UNCHANGED <<url, pending, token>>
       ELSE \* failAtOrigin: the URL stays, the browser is told to cancel.
         /\ phase' = [phase EXCEPT ![n] = "done"]
         /\ Unpend(n)
         /\ Settle(n)
         /\ UNCHANGED url
  /\ runner' = IF runner = n THEN NoNav ELSE runner
  /\ ongoing' = IF ongoing = n /\ phase'[n] = "done" THEN NoNav ELSE ongoing
  /\ UNCHANGED <<idOf, started, shown, screen, stops>>

\* The browser commits a push whose precommit handler resolved.
BrowserCommit(p) ==
  /\ phase[p] = "decided"
  /\ phase' = [phase EXCEPT ![p] = "committed"]
  /\ url' = p
  /\ UNCHANGED <<idOf, started, shown, screen, pending, token, ongoing, runner, stops>>

\* render: the `shown` check. An older one than the last to claim is aborted.
Claim(n) ==
  /\ phase[n] = "committed"
  /\ IF idOf[n] < shown
     THEN /\ phase' = [phase EXCEPT ![n] = "done"]
          /\ Settle(n)
          /\ UNCHANGED <<shown, screen, pending>>
     ELSE /\ shown' = idOf[n]
          /\ IF ClaimGap
             THEN /\ phase' = [phase EXCEPT ![n] = "claimed"]
                  /\ UNCHANGED <<screen, pending, token>>
             ELSE /\ phase' = [phase EXCEPT ![n] = "done"]
                  /\ screen' = Target(n)
                  /\ Unpend(n)
                  /\ Settle(n)
  /\ ongoing' = IF ongoing = n /\ phase'[n] = "done" THEN NoNav ELSE ongoing
  /\ UNCHANGED <<idOf, started, url, runner, stops>>

\* render: the screen published.
Publish(n) ==
  /\ phase[n] = "claimed"
  /\ phase' = [phase EXCEPT ![n] = "done"]
  /\ screen' = Target(n)
  /\ Unpend(n)
  /\ Settle(n)
  /\ ongoing' = IF ongoing = n THEN NoNav ELSE ongoing
  /\ UNCHANGED <<idOf, started, shown, url, runner, stops>>

Next ==
  \/ \E p \in Pushes : StartPush(p) \/ BrowserCommit(p)
  \/ StartBack
  \/ Stop
  \/ \E n \in Navs : Decide(n) \/ Claim(n) \/ Publish(n)

Spec == Init /\ [][Next]_vars

\* ---- The promises ----

Quiet == \A n \in Navs : phase[n] \in {"idle", "done", "gone"}

RestPendingClear == Quiet => pending = NoNav
RestTokensSettled == Quiet => \A p \in Pushes : token[p] # "waiting"
RestScreenIsUrl == Quiet /\ screen # NoNav => screen = url
=============================================================================
