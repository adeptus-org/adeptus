---------------------------- MODULE ActionRuns ----------------------------
(* What the router says of the runs of one action on one page
   (packages/effect-router/src/core/Router.ts, `runAction`): the page's summary of the intent,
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

   GivesWordBack says whether the fix of 2026-12-06 is in (it is in the code
   now): each group (the intent on the page, the source) keeps the runs that
   may still be told (`byIntent`, `bySource`); what is shown is the latest of
   them; an interrupted run leaves the group, and a settled one takes with it
   those before it.

   The promises:
   - SummaryTellsLatestLive: the page's summary is the latest run that was not
     interrupted, or nothing when every run was; never nothing while a run that
     was not interrupted is still going on or has an outcome to tell.
   - ButtonTellsLatestLive: the same for the button's state in `runs`.

   Run:  everystate specs/ActionRuns.tla                                    (the code as it is: passes)
         everystate -config specs/ActionRuns_before.cfg specs/ActionRuns.tla    (before the fix: fails)
   Read against effect-router at f70e42d, and the fix in the commit after b5fa23f. *)
EXTENDS Integers, FiniteSets

CONSTANTS Runs, NoRun, GivesWordBack

VARIABLES
  st,        \* each run: "idle", "pending", "done", "error", "gone" (interrupted)
  idOf,      \* the id each run was given, 0 before
  next,      \* `mutations`
  latest,    \* latestRun.get(runId): an id, or 0 when deleted
  summary,   \* state.actions[runId]: [id, status], or NoRun
  button,    \* state.runs, the entry of this source: [id, status], or NoRun
  told       \* with the fix: the runs that may still be told, as entries

vars == <<st, idOf, next, latest, summary, button, told>>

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
  /\ told = {}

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

Start(r) ==
  /\ st[r] = "idle"
  /\ next' = next + 1
  /\ idOf' = [idOf EXCEPT ![r] = next + 1]
  /\ latest' = next + 1
  /\ st' = [st EXCEPT ![r] = "pending"]
  /\ IF GivesWordBack THEN Tell([id |-> next + 1, status |-> "pending"])
     ELSE /\ Say(next + 1, "pending", TRUE) /\ UNCHANGED told

Finish(r) ==
  /\ st[r] = "pending"
  /\ \E outcome \in {"done", "error"} :
       /\ st' = [st EXCEPT ![r] = outcome]
       /\ IF GivesWordBack THEN Tell([id |-> idOf[r], status |-> outcome])
          ELSE /\ Say(idOf[r], outcome, latest = idOf[r]) /\ UNCHANGED told
  /\ UNCHANGED <<idOf, next, latest>>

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
