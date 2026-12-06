---------------------------- MODULE ActionRuns ----------------------------
(* What the router says of the runs of one action on one page
   (src/router/core/Router.ts, `runAction`): the page's summary of the intent,
   `state.actions[runId]`, and the button's, `state.runs` by `source`.

   Every run here is of the same intent on the same page, sent by the same
   button (a double click, or `submit` called twice with one source). Each
   run, in the order the code does it:
   - Start: `mutations` gives it its id, `latestRun[runId] := id`, then
     `say("pending")`: the summary if it is the latest, and `setSourceRun`.
   - Finish: `say("done")` or `say("error")`, the same two writes.
   - Interrupt: `forget`, only while it runs (the fiber of `act`/`submit`
     stopped by its caller, or the router's scope closing): `dropSourceRun`,
     and if it is the latest, `latestRun[runId]` and the summary deleted.
   Each step is one synchronous block of the code.

   The promises:
   - SummaryTellsLatestLive: the page's summary is the latest run that was not
     interrupted, or nothing when every run was; never nothing while a run that
     was not interrupted is still going on or has an outcome to tell.
   - ButtonTellsLatestLive: the same for the button's state in `runs`.

   Run:  everystate specs/ActionRuns.tla    (the code as it is: fails)
   Read against effect-router at f70e42d (branch three-layers). *)
EXTENDS Integers, FiniteSets

CONSTANTS Runs, NoRun

VARIABLES
  st,        \* each run: "idle", "pending", "done", "error", "gone" (interrupted)
  idOf,      \* the id each run was given, 0 before
  next,      \* `mutations`
  latest,    \* latestRun.get(runId): an id, or 0 when deleted
  summary,   \* state.actions[runId]: [id, status], or NoRun
  button     \* state.runs, the entry of this source: [id, status], or NoRun

vars == <<st, idOf, next, latest, summary, button>>

Statuses == {"pending", "done", "error"}
Entry == [id : Nat, status : Statuses]

TypeOK ==
  /\ st \in [Runs -> {"idle", "pending", "done", "error", "gone"}]
  /\ idOf \in [Runs -> Nat]
  /\ next \in Nat /\ latest \in Nat
  /\ summary \in Entry \cup {NoRun}
  /\ button \in Entry \cup {NoRun}

Init ==
  /\ st = [r \in Runs |-> "idle"]
  /\ idOf = [r \in Runs |-> 0]
  /\ next = 0 /\ latest = 0
  /\ summary = NoRun /\ button = NoRun

\* `say(status)`: the summary only if this run is the latest; the button's
\* entry unless a later run of the source is there already (setSourceRun).
Say(id, status, isLatest) ==
  /\ summary' = IF isLatest THEN [id |-> id, status |-> status] ELSE summary
  /\ button' = IF button # NoRun /\ button.id > id THEN button ELSE [id |-> id, status |-> status]

Start(r) ==
  /\ st[r] = "idle"
  /\ next' = next + 1
  /\ idOf' = [idOf EXCEPT ![r] = next + 1]
  /\ latest' = next + 1
  /\ st' = [st EXCEPT ![r] = "pending"]
  /\ Say(next + 1, "pending", TRUE)

Finish(r) ==
  /\ st[r] = "pending"
  /\ \E outcome \in {"done", "error"} :
       /\ st' = [st EXCEPT ![r] = outcome]
       /\ Say(idOf[r], outcome, latest = idOf[r])
  /\ UNCHANGED <<idOf, next, latest>>

\* `forget`, the action interrupted while it runs.
Interrupt(r) ==
  /\ st[r] = "pending"
  /\ st' = [st EXCEPT ![r] = "gone"]
  /\ button' = IF button # NoRun /\ button.id = idOf[r] THEN NoRun ELSE button
  /\ IF latest = idOf[r]
     THEN /\ latest' = 0
          /\ summary' = NoRun
     ELSE UNCHANGED <<latest, summary>>
  /\ UNCHANGED <<idOf, next>>

Next == \E r \in Runs : Start(r) \/ Finish(r) \/ Interrupt(r)

Spec == Init /\ [][Next]_vars

\* ---- The promises ----

Live == {r \in Runs : st[r] \in Statuses}
LatestLive == CHOOSE r \in Live : \A o \in Live : idOf[o] <= idOf[r]
Tells(e) ==
  IF Live = {} THEN e = NoRun
  ELSE e # NoRun /\ e.id = idOf[LatestLive] /\ e.status = st[LatestLive]

SummaryTellsLatestLive == Tells(summary)
ButtonTellsLatestLive == Tells(button)
=============================================================================
