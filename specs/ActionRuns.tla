---------------------------- MODULE ActionRuns ----------------------------
(* What the router says of the runs of one action on one page
   (packages/adeptus/src/core/Router.ts, `runAction`): the page's summary of the intent,
   `state.actions[runId]`, and the button's, `state.runs` by `source`; and when a run
   may navigate (packages/adeptus/src/core/router/actions/Actions.ts, `performAction`).

   Every run here is of the same intent on the same page, sent by the same
   button (a double click, or `submit` called twice with one source). Each
   run, in the order the code does it:
   - Start: `mutations` gives it its id, `latestRun[runId] := id`, then
     `say("pending")`: the summary if it is the latest, and `setSourceRun`.
     It notes the screen it was sent from: `navigations.latest()` (and the
     history entry, which moves with it here).
   - Guard: its route's guards answer (`openAction`): open, and the action runs;
     refused, `say("error")`; or a redirect, which navigates to the guard's
     target (`backend.navigate`, a push) and ends the run with `say("error")`
     (`ActionRedirected`).
   - Finish: once open, `say("done")` or `say("error")`, the same two writes. A
     save that names a destination navigates to it (`AfterSave`, `redirect`)
     only while the run owns the screen (`ownsScreen`).
   - Interrupt: `forget`, only while it runs (the fiber of `act`/`submit`
     stopped by its caller, or the router's scope closing): `dropSourceRun`,
     and if it is the latest, `latestRun[runId]` and the summary deleted.
   - Navigate: the user starts a navigation (a link, Back), which is the
     latest from then on. The page's state stays until it commits, which is
     left out: what is told of the runs is still the page's.
   Each step is one synchronous block of the code.

   GivesWordBack says whether the fix of 2026-12-06 is in (it is in the code
   now): each group (the intent on the page, the source) keeps the runs that
   may still be told (`byIntent`, `bySource`); what is shown is the latest of
   them; an interrupted run leaves the group, and a settled one takes with it
   those before it.

   GuardRedirectOwns says whether a guard's redirect navigates only while the
   run owns the screen, as a save's does: `ownsScreen()` (the run is the
   router's generation's, no navigation started since it was sent, and the
   page's summary of the intent is this run) checked as it navigates, after
   the run told its error. Without it, the redirect navigated whatever
   happened since the run was sent.

   The promises:
   - SummaryTellsLatestLive: the page's summary is the latest run that was not
     interrupted, or nothing when every run was; never nothing while a run that
     was not interrupted is still going on or has an outcome to tell.
   - ButtonTellsLatestLive: the same for the button's state in `runs`.
   - NavigatesOnlyWhileOwner: a run never navigates once a newer navigation
     (the user's, or another run's) has superseded the one it was sent from.

   Run:  everystate specs/ActionRuns.tla                                              (the code as it is: passes)
         everystate -config specs/ActionRuns_before.cfg specs/ActionRuns.tla              (before the fix of the word: fails)
         everystate -config specs/ActionRuns_before_redirect.cfg specs/ActionRuns.tla     (before the guard checked: fails NavigatesOnlyWhileOwner)
   Read against adeptus at f70e42d, and the fix in the commit after b5fa23f; its
   navigations against 4e64cea6. *)
EXTENDS Integers, FiniteSets

CONSTANTS Runs, NoRun, GivesWordBack, GuardRedirectOwns, MaxNavigations

VARIABLES
  st,        \* each run: "idle", "pending", "done", "error", "gone" (interrupted)
  idOf,      \* the id each run was given, 0 before
  next,      \* `mutations`
  latest,    \* latestRun.get(runId): an id, or 0 when deleted
  summary,   \* state.actions[runId]: [id, status], or NoRun
  button,    \* state.runs, the entry of this source: [id, status], or NoRun
  told,      \* with the fix: the runs that may still be told, as entries
  guard,     \* each run: "asking" its guards, or "open" once they let it through
  nav,       \* navigations.latest(): how many navigations started
  navAt,     \* each run: the navigation it was sent from
  navs,      \* the navigations the user started
  late       \* a run navigated after a newer navigation superseded its own

vars == <<st, idOf, next, latest, summary, button, told, guard, nav, navAt, navs, late>>

Statuses == {"pending", "done", "error"}
Entry == [id : Nat, status : Statuses]

TypeOK ==
  /\ st \in [Runs -> {"idle", "pending", "done", "error", "gone"}]
  /\ idOf \in [Runs -> Nat]
  /\ next \in Nat /\ latest \in Nat
  /\ summary \in Entry \cup {NoRun}
  /\ button \in Entry \cup {NoRun}
  /\ guard \in [Runs -> {"asking", "open"}]
  /\ nav \in Nat /\ navAt \in [Runs -> Nat] /\ navs \in Nat
  /\ late \in BOOLEAN

Init ==
  /\ st = [r \in Runs |-> "idle"]
  /\ idOf = [r \in Runs |-> 0]
  /\ next = 0 /\ latest = 0
  /\ summary = NoRun /\ button = NoRun
  /\ told = {}
  /\ guard = [r \in Runs |-> "asking"]
  /\ nav = 0 /\ navAt = [r \in Runs |-> 0] /\ navs = 0
  /\ late = FALSE

\* `say(status)`: the summary only if this run is the latest; the button's
\* entry unless a later run of the source is there already (setSourceRun).
Say(id, status, isLatest) ==
  /\ summary' = IF isLatest THEN [id |-> id, status |-> status] ELSE summary
  /\ button' = IF button # NoRun /\ button.id > id THEN button ELSE [id |-> id, status |-> status]

\* With the fix: what is shown is the latest entry told, or nothing.
LatestOf(es) == IF es = {} THEN NoRun ELSE CHOOSE e \in es : \A o \in es : o.id <= e.id
Tell(e) == LET kept == {o \in told : o.id # e.id /\ (e.status = "pending" \/ o.id > e.id)} \cup {e}
           IN /\ told' = kept
              /\ summary' = LatestOf(kept)
              /\ button' = LatestOf(kept)

\* The run's outcome told: `say("done")` or `say("error")`.
Settle(r, outcome) ==
  /\ st' = [st EXCEPT ![r] = outcome]
  /\ IF GivesWordBack THEN Tell([id |-> idOf[r], status |-> outcome])
     ELSE /\ Say(idOf[r], outcome, latest = idOf[r]) /\ UNCHANGED told

\* `ownsScreen()`, once the run told its outcome: no navigation started since it was
\* sent, and the page's summary of the intent is this run.
OwnsScreen(r) == nav = navAt[r] /\ summary' # NoRun /\ summary'.id = idOf[r]

\* The run navigates (`backend.navigate`, `navigations.afterAction`), or does not.
NavigatesIf(r, goes) ==
  IF goes THEN /\ nav' = nav + 1
               /\ late' = (late \/ nav # navAt[r])
          ELSE UNCHANGED <<nav, late>>

Start(r) ==
  /\ st[r] = "idle"
  /\ next' = next + 1
  /\ idOf' = [idOf EXCEPT ![r] = next + 1]
  /\ latest' = next + 1
  /\ st' = [st EXCEPT ![r] = "pending"]
  /\ navAt' = [navAt EXCEPT ![r] = nav]
  /\ IF GivesWordBack THEN Tell([id |-> next + 1, status |-> "pending"])
     ELSE /\ Say(next + 1, "pending", TRUE) /\ UNCHANGED told
  /\ UNCHANGED <<guard, nav, navs, late>>

\* `openAction`: its guards let it through, refuse it, or lead elsewhere.
Guard(r) ==
  /\ st[r] = "pending" /\ guard[r] = "asking"
  /\ \E answer \in {"open", "refused", "redirect"} :
       CASE answer = "open" ->
              /\ guard' = [guard EXCEPT ![r] = "open"]
              /\ UNCHANGED <<st, summary, button, told, nav, late>>
         [] answer = "refused" ->
              /\ Settle(r, "error")
              /\ UNCHANGED <<guard, nav, late>>
         [] answer = "redirect" ->
              /\ Settle(r, "error")
              /\ NavigatesIf(r, ~GuardRedirectOwns \/ OwnsScreen(r))
              /\ UNCHANGED guard
  /\ UNCHANGED <<idOf, next, latest, navAt, navs>>

\* The action ran: done, perhaps with a destination it follows while it owns the
\* screen (`AfterSave`, `redirect`), or an error.
Finish(r) ==
  /\ st[r] = "pending" /\ guard[r] = "open"
  /\ \E outcome \in {"done", "error"}, destination \in BOOLEAN :
       /\ Settle(r, outcome)
       /\ NavigatesIf(r, outcome = "done" /\ destination /\ OwnsScreen(r))
  /\ UNCHANGED <<idOf, next, latest, guard, navAt, navs>>

\* `forget`, the action interrupted while it runs.
Interrupt(r) ==
  /\ st[r] = "pending"
  /\ st' = [st EXCEPT ![r] = "gone"]
  /\ IF GivesWordBack
     THEN LET rest == {o \in told : o.id # idOf[r]}
          IN /\ told' = rest
             /\ summary' = LatestOf(rest)
             /\ button' = LatestOf(rest)
             /\ UNCHANGED latest
     ELSE /\ button' = IF button # NoRun /\ button.id = idOf[r] THEN NoRun ELSE button
          /\ IF latest = idOf[r]
             THEN /\ latest' = 0
                  /\ summary' = NoRun
             ELSE UNCHANGED <<latest, summary>>
          /\ UNCHANGED told
  /\ UNCHANGED <<idOf, next, guard, nav, navAt, navs, late>>

\* The user starts a navigation: the latest from now on.
Navigate ==
  /\ navs < MaxNavigations
  /\ navs' = navs + 1
  /\ nav' = nav + 1
  /\ UNCHANGED <<st, idOf, next, latest, summary, button, told, guard, navAt, late>>

Next == Navigate \/ \E r \in Runs : Start(r) \/ Guard(r) \/ Finish(r) \/ Interrupt(r)

Spec == Init /\ [][Next]_vars

\* ---- The promises ----

Live == {r \in Runs : st[r] \in Statuses}
LatestLive == CHOOSE r \in Live : \A o \in Live : idOf[o] <= idOf[r]
Tells(e) ==
  IF Live = {} THEN e = NoRun
  ELSE e # NoRun /\ e.id = idOf[LatestLive] /\ e.status = st[LatestLive]

SummaryTellsLatestLive == Tells(summary)
ButtonTellsLatestLive == Tells(button)

NavigatesOnlyWhileOwner == ~late
=============================================================================
