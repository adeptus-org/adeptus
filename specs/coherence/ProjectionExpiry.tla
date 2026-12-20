-------------------------- MODULE ProjectionExpiry --------------------------
(* Session A remembers Summary@1 built from Lesson@1. B may independently
   replace any of the three keys once, without notifying A. A prepares a
   dashboard from summary, lesson, or both. A mutation of lesson follows
   A's remembered graph. The reference answer below uses the actual inputs
   of the published values, independent of the algorithm for walking edges. *)
EXTENDS Naturals

CONSTANTS CheckInputs, CheckEdges, CheckPlan, FollowAll
L == "lesson"
S == "summary"
D == "dashboard"
Keys == {L, S, D}
Inputs == {{L}, {S}, {L, S}}
Initial == [k \in Keys |-> IF k = D THEN 0 ELSE 1]
VARIABLES rev, owner, inputs, seen, stage, published, plan, removed, done
vars == <<rev, owner, inputs, seen, stage, published, plan, removed, done>>

Init ==
  /\ rev = Initial /\ owner = Initial
  /\ inputs = {} /\ seen = Initial /\ stage = "idle" /\ published = FALSE
  /\ plan = Initial /\ removed = {} /\ done = FALSE

\* B's second revision has no inputs. A never learns its graph.
Replace(k) ==
  /\ ~done /\ rev[k] = 1
  /\ rev' = [rev EXCEPT ![k] = 2]
  /\ UNCHANGED <<owner, inputs, seen, stage, published, plan, removed, done>>

Prepare(deps) ==
  /\ stage = "idle"
  /\ inputs' = deps /\ seen' = rev /\ stage' = "encoding"
  /\ UNCHANGED <<rev, owner, published, plan, removed, done>>

\* A revision is meaningful only together with the value that supplied it.
SameInputs ==
  /\ \A k \in inputs : seen[k] = rev[k]
  /\ (S \in inputs /\ seen[S] = 1) => rev[L] = 1
Install ==
  /\ stage = "encoding"
  /\ published' = (~CheckInputs \/ SameInputs)
  /\ IF published'
     THEN /\ rev' = [rev EXCEPT ![D] = 1]
          /\ owner' = [owner EXCEPT ![D] = 1]
     ELSE UNCHANGED <<rev, owner>>
  /\ stage' = "installed"
  /\ UNCHANGED <<inputs, seen, plan, removed, done>>

\* Each edge identifies both its parent revision and its input revision.
Reads(p) ==
  CASE p = S -> {L}
    [] p = D -> IF ~FollowAll /\ S \in inputs THEN {S} ELSE inputs
    [] OTHER -> {}
Observed(p,k) == IF p = S THEN 1 ELSE seen[k]
Owned(snapshot,p) == owner[p] # 0 /\ owner[p] = snapshot[p]
Step(snapshot, roots) ==
  roots \cup {p \in {S,D} :
    \E k \in Reads(p) \cap roots :
      ~CheckEdges \/ (Owned(snapshot,p) /\ Observed(p,k) = snapshot[k])}

\* Two hops cover every path in this DAG. The legacy traversal waits until
\* after both hops before checking ownership of individual candidates.
Cascade(snapshot) ==
  {p \in Step(snapshot, Step(snapshot, {L})) \ {L} : Owned(snapshot,p)}

PlanExpiry ==
  /\ stage = "installed"
  /\ plan' = rev /\ stage' = "planned"
  /\ UNCHANGED <<rev, owner, inputs, seen, published, removed, done>>

Apply ==
  /\ stage = "planned"
  /\ IF CheckPlan /\ plan # rev
     THEN /\ stage' = "installed" /\ UNCHANGED <<done, removed>>
     ELSE /\ stage' = "done" /\ done' = TRUE /\ removed' = Cascade(plan)
  /\ UNCHANGED <<rev, owner, inputs, seen, published, plan>>

Next ==
  \/ \E k \in Keys : Replace(k)
  \/ \E deps \in Inputs : Prepare(deps)
  \/ Install \/ PlanExpiry \/ Apply
Spec == Init /\ [][Next]_vars

\* An independent oracle for these three keys. A second live path through
\* a direct input still counts if the path through summary has disappeared.
SummaryAffected == rev[S] = 1 /\ rev[L] = 1
DashboardAffected ==
  /\ rev[D] = 1
  /\ \/ L \in inputs /\ seen[L] = rev[L]
     \/ S \in inputs /\ seen[S] = rev[S] /\ SummaryAffected
Expected == (IF SummaryAffected THEN {S} ELSE {})
            \cup (IF DashboardAffected THEN {D} ELSE {})

\* Compare at the instant of publication. Later input changes are permitted.
InputsAtPublication == [][Install => (published' = SameInputs)]_vars
\* Isolate the observed incident from other stale edges. A dashboard built
\* solely from the independent replacement of summary has no path to lesson.
IndependentSurvives ==
  (done /\ rev[D] = 1 /\ inputs = {S} /\ seen[S] = 2) => D \notin removed
OnlyCurrentPaths == done => removed \subseteq Expected
EveryCurrentPath == done => Expected \subseteq removed
=============================================================================
