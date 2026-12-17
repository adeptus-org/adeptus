# Cache publication contracts

The [publication invariants](../cache-coherence.md#publication-contract-after-the-audit-of-073be0a2)
describe cache publication. The negative controls cover audits three through seven and release stabilization.
The [implementation guide](design.md) links each boundary to its runtime checks.

## What the models establish

| Model                                            | Scope                                                                              | Distinct states with TLC 1.8.0 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- | -----------------------------: |
| [ReservationLifetime](ReservationLifetime.tla)   | One idle memory key, two reservations, two external changes, one possible rotation |                          5,210 |
| [ReservationEvidence](ReservationEvidence.pcal)  | One reserved page, two input levels, two known names, one external change          |                            360 |
| [ReservationGraph](ReservationGraph.pcal)        | One family, two members, an indirect input, stored and one-shot answers            |                            144 |
| [FamilyRetention](FamilyRetention.pcal)          | A member, its source and tag, a warm or cold writer, collection and publication    |                            412 |
| [ReservationBoundary](ReservationBoundary.pcal)  | First use, indirect cycles, family expiry and cancellation at submission           |                             92 |
| [FamilyRevision](FamilyRevision.pcal)            | Two inputs, a detached member, an ambiguous name and a possible self-observation   |                            236 |
| [SharedStorage](../SharedStorage.tla)            | Two sessions, one key, one relevant tag, up to two attempts and two expiries       |                         17,512 |
| [ProjectionExpiry](ProjectionExpiry.tla)         | Three keys, two sessions, one replacement per key, direct and transitive inputs    |                            385 |
| [CheckedUpdate](CheckedUpdate.tla)               | One checked update on a held base, one competing replacement, three failure sites  |                             20 |
| [StorageAddress](StorageAddress.tla)             | 165 records across three partitions, all ordered pairs including identical records |                         27,225 |
| [VersionCompatibility](VersionCompatibility.tla) | Two keys, three changes, one raw observation and one scoped observation            |                          1,959 |

### Reservation and collection

A reservation captures its base before the frame arrives or the reader binds.
Either may come first. `Collect` can discard the idle payload. The target retains
the revision until the last live operation finishes or is cancelled. Rotation
cancels all live operations. `Reclaimable` checks that collection can remove the
revision after release. Scheduling a future collection is outside the model.

A separate history counter observes changes even if the cache forgets its
token. Only the invariant can use this counter. The algorithm has no
permanent history table. The control permits the following sequence.

```text
Reserve A at 0 -> write 1 -> collect to 0 -> receive and bind -> accept A
```

An additional control starts at 1 and collects to 0 without an intervening
write. Rejecting every collected reservation would lose a valid answer here.
The memory collection regression exercises this case. The model assumes an otherwise
usable response, abstracts elapsed time and omits untracked callers that keep
a version string indefinitely.

### Evidence from reservation through delivery

[ReservationEvidence](ReservationEvidence.pcal) starts with a page that depends on
an input derived from a source. A collector may drop the payload before or during
encoding. The input must still react to its tag and source. The page declares a
tag and a query family. Adoption may repeat any subset. A local invalidation
can also touch the input without changing its revision.

The model records one event independently of the evidence available to the
algorithm. `PendingGraph` rules out accepting the page after indirect expiry.
`KnownAtPublication` checks all original names at the final decision.
`CurrentDelivery` requires an unchanged input revision even for a single
delivery. `UnchangedCanPublish` covers both no change and an unrelated expiry.
Multiple simultaneous changes and backend failures are outside this model.

### Query families and indirect inputs

[ReservationGraph](ReservationGraph.pcal) distinguishes an observer of all
items from a reader of item B. A change to A reaches the observer while B
stays usable. An explicit family expiry reaches both. The same rule holds
at admission and after publication. A source replacement or revocation
reaches a page through an intermediate input, including for one-shot delivery.
The oracle uses the event and target independently of graph traversal.
This model considers one event and abstracts storage transactions.

### Family evidence across sessions and collection

[FamilyRetention](FamilyRetention.pcal) splits preparation from commit. A writer
may lack all local edges. A member may have detached from its source and tag
before the reservation. One change can occur before preparation, between
preparation and commit, or before a fresh reader checks the published page.
Collection may release payloads throughout the trace.

`PendingSafe` rules out committing an obsolete answer, including one-shot
delivery. `StoredSafe` covers reuse. `Independent` requires unrelated changes
and detached dependencies to leave the answer usable. `PayloadReleased`
checks that evidence retention still permits payload eviction. The model
abstracts atomic index maintenance as a shared edge. Runtime tests exercise
concurrent edge registration, failed reads and retries of the physical batch.

### Family identity and retirement

[FamilyRevision](FamilyRevision.pcal) starts with an active or retired member.
The writer may remember its old inputs. The event can change the member,
one input, or an unrelated key before preparation, during commit preparation
or after publication. `Identity` checks that even a JSON-shaped name observes
a member change. `WriterIndependent` requires a fresh projection to survive
changes to detached inputs. `ReadAfterPublication` checks that a successful
publication cannot invalidate itself. The model abstracts the key codec and
index as observations. The runtime tests exercise the actual names and
compare-and-set operations.

### Submission boundaries

[ReservationBoundary](ReservationBoundary.pcal) separates planning, submission,
acknowledgement and the next read. Family expiry reaches the first member and
its exact observers before any reverse edge exists. An unchanged sibling
remains independent. A member cannot consume an input which already depends
on it directly or through its family. Cancellation can withdraw a plan until
submission. Once submitted, the local transition completes with the commit.
The runtime tests exercise the graph walk and commit with separate gates.

### Rejected alternative for raw strings

The two-key model distinguishes local absence from the exposed token for
absence. Positive numbers are unique writes. Negative numbers represent
successive periods after collection. The decision compares the external
token for a raw caller and the local revision for a scoped caller. The
history counters are test oracles. With a bounded number of changes, TLC
checks that an obsolete raw comparison never succeeds and a live reservation
keeps an exact comparison even if another key is collected.

The stronger condition that every raw absence comparison survive unrelated
collection fails. This is why only a scoped reservation can authorize publication. The runtime has no global absence counter. Rotation, serialization and the time between admission
and publication are outside this model.

### Conditional adoption

`Stamp` observes a revision and the epoch of a known tag. `Encoded` finishes
suspendable preparation. `Save` checks both at publication. The history field
`origin` lets TLC detect whether a late stamp concealed an intervening expiry.
A tag-only expiry can leave the key revision unchanged.

```text
Stamp at epoch 0 -> Expire tag to 1 -> Encoded takes 1 -> Save accepts
```

The check starts at adoption. Earlier server execution, transport and tags
discovered only after decoding require separate evidence or a conservative
fallback. `AcceptsUnchanged` requires a save with unchanged evidence to succeed
in this fault-free model. It makes blanket rejection detectable.

### Graph and invalidation

A remembers Summary@1 derived from Lesson@1. B may replace Summary with an
independent Summary@2. A can then publish Dashboard@1 from Summary@2 while
still remembering the obsolete edge from Summary@1 to Lesson@1.

```text
A's old evidence       Lesson@1 <- Summary@1
Current observations               Summary@2 <- Dashboard@1
```

The model compares a two-hop walk with an independent expression for the
affected keys. It checks input revisions at installation, then checks the
invalidation plan against changes before application. `removed` records the
transaction's retirement set. No subsequent read is needed to expose an
incorrect deletion. If Dashboard also reads Lesson directly, losing the path
through Summary still leaves the direct one. The initiating operation can be
expiry or replacement of Lesson. Only its effect on dependents is modeled.
Cycles, tag families, collection during traversal and multiple concurrent
planners remain outside this graph.

### Checked update and addressing

A real conflict may reject an update. An atomic storage failure must preserve
its identity as an error and leave the held base untouched. This model covers
errors before an acknowledged commit. It omits ambiguous outcomes after a
backend has committed and lost its acknowledgement. `Once` checks callback
execution, and `AccurateOutcome` also checks the uncontended success case.

The address model uses sequences of delimiter-separated components. It tries
empty names, kind-like names and ambiguous partition boundaries. The target
uses a separate format marker, an explicit partition length and a kind for
every record. The text adapter uses a new prefix and counts UTF-16 code units. Runtime tests cover partition framing and legacy isolation.

## Expected counterexamples

The first group isolates behavior observed in audits three through seven and release stabilization.
The second tests additional design assumptions.

| Control                        | Expected violation   | Failure                                                       |
| ------------------------------ | -------------------- | ------------------------------------------------------------- |
| ReservationBoundary_missing    | FirstMember          | An unseeded member misses the family expiry                   |
| ReservationBoundary_shallow    | NoCycle              | An intermediate entry hides a cycle                           |
| ReservationBoundary_masked     | Cancellable          | Cancellation during graph planning still submits the mutation |
| FamilyRevision_alias           | Identity             | A numeric suffix identifies an entry instead of a family      |
| FamilyRevision_local           | WriterIndependent    | A former input advances the family revision again             |
| FamilyRevision_cycle           | ReadAfterPublication | Publication changes its own observed revision                 |
| FamilyRetention_cold           | PendingSafe          | A cold writer consults only its own graph                     |
| FamilyRetention_collect        | PendingSafe          | An idle sweep drops the member path                           |
| FamilyRetention_commit         | PendingSafe          | A change between preparation and commit goes unchecked        |
| FamilyRetention_stale          | Independent          | A detached member still follows its previous source           |
| ReservationGraph_pending       | PendingFamily        | A member changes before publication                           |
| ReservationGraph_published     | PublishedFamily      | A stored page loses its family edge                           |
| ReservationGraph_transitive    | TransitiveInputs     | A one-shot answer misses an indirect change                   |
| ReservationGraph_siblings      | IndependentKeys      | Expiring one member retires an unrelated sibling              |
| ReservationEvidence_collection | PendingGraph         | Collection loses tag or source edges                          |
| ReservationEvidence_encoding   | KnownAtPublication   | Publication checks only repeated names                        |
| ReservationEvidence_delivery   | CurrentDelivery      | One-shot delivery ignores an input revision                   |
| StorageAddress_text            | DisjointAddresses    | A value called version:lesson aliases the lesson revision     |
| ReservationLifetime_gc         | NoRestoredAuthority  | Collection restores an old permission                         |
| ProjectionExpiry_edges         | IndependentSurvives  | Filtering after traversal retires an independent dashboard    |
| SharedStorage_late             | NoBorrowedEpoch      | A response acquires a stamp after encoding                    |
| CheckedUpdate_swallow          | TypedFailure         | A failed read looks like a conflict                           |
| CheckedUpdate_validate         | ValidationFailure    | A failed validation looks like a conflict                     |
| CheckedUpdate_evict            | FailurePreservesBase | A failed observation evicts the held base                     |

| Additional control             | Expected violation             | Failure                                                                   |
| ------------------------------ | ------------------------------ | ------------------------------------------------------------------------- |
| ReservationLifetime_lost       | UnchangedCanCommit             | Collection rejects an unchanged nonempty base                             |
| ProjectionExpiry_inputs        | InputsAtPublication            | An input changes during preparation                                       |
| ProjectionExpiry_plan          | OnlyCurrentPaths               | The plan becomes obsolete before application                              |
| ProjectionExpiry_branch        | EveryCurrentPath               | Traversal misses a direct dependency                                      |
| VersionCompatibility_reset     | RawSafe                        | Deleting a revision restores the initial raw token                        |
| VersionCompatibility_unrelated | UnrelatedCollectionTransparent | A shared absence token conservatively rejects an unchanged raw comparison |

## Reproduce

Run from the repository root with `everystate` on PATH. The runner translates
the five PlusCal sources in a temporary directory. To reproduce CI, use
everystate 0.4.12, put Java 21 on PATH and set `TLA2TOOLS` to the absolute
path of the [pinned TLC jar](../../.github/workflows/models.yml). All 64 configurations have
an explicit expected result, including the controls for the discarded design.

```sh
npm run qa:specs
```

The checks cover finite safety properties. They cannot establish unbounded
progress, correctness of a particular adapter, or all interactions between
these models. Runtime tests replay the traces at the storage, session and hydration boundaries.
