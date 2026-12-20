# Cache coherence refactor

Reuse, load lifetime, local publication and opt-in shared publication are implemented.
The existing cache layers keep their behavior. Cross-session atomicity requires
a backend that implements `AtomicStorage`.

## Before (593766ae)

```text
read in memory ------> expiry token ------------------------> answer
read from storage ---> version + epochs + input revisions --> install
update --------------> held value --------------------------> change
load ----------------> start epochs + local clock ----------> land
adopt / revoke ------> check version -----------------------> write

session A lock --> set version --> edit memory --> save / remove --> notify
session B lock --> set version --> edit memory --> save / remove --> notify
                       |                                |
                       +------- shared text store ------+
```

Two writers can both read revision V before either writes. A writer paused after
publishing its revision can replace a newer payload when it resumes. The expiry
token alone cannot detect an adoption or revocation.

## Target

```text
Navigation API --> Router (when ready, source, history) --> typed screen
                      |                           ^
                      v                           |
             loaders / queries / actions ------> Store
                                                  |
                   +------------------------------+-----------------+
                   v                              v                 v
              Loads + Scope                cache policy         Cache.none
           producer + readers             observe / decide     one read only
                   |                              |
                   +--> run effect, encode ------>|
                                                  v
                                      conditional publication
                                      /                      \
                            one local state           shared transaction
                             Ref.modify             validate + write atomically
                                      \                      /
                                       accepted change only
                                                  |
                                   observers / journal / DevTools
```

The router decides when a screen may commit and which element receives feedback.
A loader can run multiple queries and arbitrary Effects. Actions request changes
through Store. UI types, SSR hydration, explicit history persistence and journal
consumers keep their existing boundaries. A navigation snapshot has its own
permission and lifetime. `Cache.none` retains no reusable value.

## Invariants

- A producer identifies one execution. A key identifies data. A revision identifies
  the state a conditional write may replace. Freshness describes reuse over time.
- Reuse checks the key revision, expiry epochs for names and tags, and the observed
  input revisions. A synchronous peek describes this session's last local view.
- Only a winning transition can publish its value, dependency edges and notification.
  A revoked value leaves a revision that fences a delayed writer.
- A retry may repeat a read within budget. It must never replay an application
  update callback. Keep loaders, codecs, tracing and external I/O outside any
  retryable in-memory transaction.
- A successful shared commit has one point at which its preconditions hold and its
  effects become visible. An interrupted caller cannot convert a conflict into success.
  Remote notifications may accelerate eviction. Missing one must be safe.

### Publication contract after the audit of 073be0a2

The [bounded models](coherence/README.md) check these requirements independently.
The [implementation guide](coherence/design.md) maps them to scopes, transaction
boundaries, regression tests and storage formats.

| Invariant                  | Required behavior                                                                                                                                                                                         | Principal check                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Reservation lifetime       | Until completion, cancellation or session rotation, a reservation must distinguish an unchanged key from one changed and then collected. A pending reservation may outlive the payload.                   | `NoRestoredAuthority`, `UnchangedCanCommit`    |
| Evidence before suspension | An answer begins with the revision and relevant expiry evidence it will need at publication. An expiry during preparation invalidates that answer even if encoding finishes later.                        | `NoBorrowedEpoch`, `AcceptsUnchanged`          |
| Dependency identity        | A committed edge names the consumer revision and the exact revision of the input used to compute it. If any required input changes before commit, the prepared projection loses authority.                | `InputsAtPublication`                          |
| Invalidation scope         | Each transitive retirement needs a path of current edges at commit. A stale path stops at the first mismatch. An alternative current path still counts.                                                   | `OnlyCurrentPaths`, `EveryCurrentPath`         |
| Family evidence            | An indirect change to a member fences pending and stored family observers even after idle collection or when the writer has no local graph. Detached edges and unrelated changes leave them valid.        | `PendingSafe`, `StoredSafe`, `Independent`     |
| Family identity            | An entry and a family have disjoint names even when the query name ends in valid JSON.                                                                                                                    | `Identity`                                     |
| Writer independence        | The shared graph alone decides which current consumers to retire. A local observation of a past edge cannot retire a later projection.                                                                    | `WriterIndependent`                            |
| Publication consistency    | A stored projection cannot invalidate its own inputs during publication.                                                                                                                                  | `ReadAfterPublication`                         |
| Checked failures           | A backend failure during read, validation or commit reaches the typed error channel. An unavailable backend supplies no evidence that the held base is obsolete. A real conflict can reject the mutation. | `TypedFailure`, `FailurePreservesBase`, `Once` |
| Address identity           | The storage address uniquely identifies the partition, record kind and full logical name. Deleting one record cannot delete another. Legacy bytes cannot alias the new format.                            | `DisjointAddresses`, `LegacyIsolated`          |

The [reservation model](coherence/ReservationEvidence.pcal) refines these
requirements after the audit of `b4f4ac16`. Collection preserves the tags and
transitive inputs of pending revisions (`PendingGraph`). Publication checks
all original names even when the caller omits them after encoding
(`KnownAtPublication`). A one-shot delivery also compares the revisions of
known inputs (`CurrentDelivery`).

The acceptance point remains the storage transaction for an atomic backend.
Evidence captured earlier must still hold at that point. This leaves the router
responsible for the lifetime of a pending screen and the cache responsible for
validating publication. A session can release a revision when no pending operation
or retained dependency needs it. A version string is read-only evidence. Conditional mutations require
a live reservation from the issuing session.

## Delivery order and gates

1. **Reuse and lifetime (implemented).** Use one validity check for held and
   stored answers and validate the base of an update before application code.
   Capture the revision at load start. Follow an exact local retirement of a
   projection whose running replacement will validate its own inputs. Check again
   after encoding. If another session already committed a fresh direct value,
   reuse the validated winner without issuing another request. On repeated
   conflicts, spend the retry budget without persisting or revoking a winner.
   Use one scoped FiberMap deadline per producer fiber.
   Gate on the warm/cold, remote mutation, suspended codec, retry exhaustion and
   repeated departure cases. Count expected failures separately.
2. **Local publication (implemented).** Prepare under the key's RcMap-backed
   semaphore. Encode values before admission. The session checks the base,
   publishes a single local transition and announces the accepted change.
   A conflict or a closed session skips publication. The single Ref preserves
   synchronous inspection and the existing PubSub subscription contract.
3. **Shared publication (implemented).** Add an opt-in storage service with a consistent read
   and a conditional commit. Validate the partition, revision, expiry stamps and
   input revisions inside the same transaction that publishes the next revision,
   payload or tombstone, and affected stamps. Distinguish conflicts from typed
   storage failures. Update local projections and notify only after acceptance.
   Prove the contract with a shared in-memory implementation, then a transactional
   browser adapter. Keep text-only adapters explicitly best effort across writers.
   Move the four raw multi-writer scenarios to a contract suite with a barrier
   before the atomic operation. Keep the text-store counterexamples as controls.
4. **Release gates (implemented).** Exercise storage refusal, cancellation at each boundary,
   rotation, a late SSR payload, two real tabs with delayed notifications, and
   retained history under Cache.none. Check typed views, action errors, navigation
   readiness and DevTools events. Measure storage reads per warm hit and deep
   dependency graph, run both cache modes and keep the starter bundle budget.
   Extend SharedStorage to model conflicting writers and split publication.

## Local publication

```text
                     prepare under key
              schema / callback / encoding
                            |
                   reserve storage access
                    /                   \
         independent key          graph or expiry batch
                    \                   /
                   check base and inputs
                   /                    \
              conflict             persist changes
              or closed                  |
                                one Ref transition
                             value + edges + evictions
                                         |
                                    notify readers
```

The key permits serialize updates to the same value. Publication uses two
Effect semaphores. Admission prevents a stream of single writers from passing
a waiting batch. Independent writes can overlap. A writer discovering a new
observer after admission releases its permit before requesting a batch.
Children never inherit their parent's permits. The old CommitLock and the
post-write scan in a finalizer are gone.

A session can still discover a changed storage token before persistence
finishes. It waits to evict a stale value and checks its identity again.
Events follow the Ref transition. PubSub delivery is separate from the state
change and is scoped to the session. The storage adapter must finish its
operations independently of cache writes queued behind them.

The model and runtime regressions cover concurrent siblings, cancellation,
writer progress and simultaneous expiry requests from codecs. Sixty seeded
schedules exercise the storage port. The router test varies the scheduler
budget from 1 to 400. An initial PartitionedSemaphore implementation stalled
at 202 with Effect 4.2.1. The version using Semaphore.withPermits passed
that test. LocalPublication explored 712 distinct states. Both controls found
their expected violation. The expanded interleaving and local publication
tests ran three times with expected failures enabled as ordinary assertions.
Each run passed 34 cases and reproduced the same four text-store races.
Two accept two conditional writers and two allow delayed payloads to undo
newer decisions. These require shared publication.

## Shared publication

```ts
import * as Cache from "@adeptus/core/cache"

export const shared = Cache.atomic(Cache.indexedDB("app-cache"))
```

```text
                     session and key
                            |
             read base, stamps and inputs
                            |
             prepare conditional batch
                            |
        +-------------------+---------------------+
        |          AtomicStorage.commit           |
        |  compare every observation, then apply  |
        |  revisions + bytes or removals + epochs |
        +-------------------+---------------------+
             /              |                \
        conflict         accepted         storage error
         false              |             CacheStorageError
                            v
                install local projections
                            |
                    notify subscribers
```

The storage layer supplies two operations. A read returns the text or absence
of one partitioned key. A commit validates every observed value, including
absence, and applies the entire write set. Validating an empty write set
establishes a consistent snapshot for a warm or cold read. An operation's
fiber-local journal shares observations with nested checks. It is discarded
after the operation. No writer registry or cross-tab notification is required.

Each partition starts with the length of its identity. Values, revisions and
epochs and dependency evidence have distinct prefixes. Each committed value
records its revision, direct inputs, tags and expiry stamps independently of
its encoded payload. These observations remain available after the seven-day
payload limit and for values without a persistence schema. They contain no
response body. Validation follows each observed revision transitively. Missing,
malformed or mismatched evidence for a nonempty revision prevents reuse.
A local value that wins during a load must pass the same check at landing.

An absent revision or marker starts at the empty token. A failed or malformed
observation cannot establish that starting state. The load spends its existing
retry budget and cannot publish on the strength of an uncertain observation.

An expiry or replacement compares the affected keys and advances the partition
marker in the same transaction. Custom adapters must apply `Cache.nextMarker` to the
latest value of each key in the optional `batch.advance` array inside that
transaction. The array replaces the single marker key. A query member
advances the marker for observers of its family. Exact readers of a sibling
only watch their own revision and the explicit family expiry epoch. Competing
writers on unrelated keys can both succeed. A loader uses this marker to
detect invalidations of tags it discovered only after starting.

The atomic adapter commits the reverse edges for inputs, tags and families
with the revisions they describe. Every changed path to a member advances
its family marker, even in a session with an empty local graph. The adapter
compares all visited rows at commit. The [family model](coherence/FamilyRetention.pcal)
covers the same validity rule across idle collection and one-shot delivery.

A revocation removes the payload and retains
the new revision. When a session follows its own dependency graph, it can
retire the shared record only if it still owns the observed revision.
A replacement may have different dependencies. An explicit expiry of the
key itself always targets the current revision.

The in-process reference implementation uses one `Ref.modify` over an immutable
HashMap. Share the same `AtomicStorage` instance across sessions. IndexedDB
uses a dedicated database. Its final comparison and writes share a native
transaction, and only the completion event acknowledges the batch. Scoped
release closes the connection. A database open failure reaches the layer's
error channel.

A conflict never replays an update callback. Unconditional set and expiry
may retry preparation up to three times. A storage failure is logged and
skips publication. A loaded value can still serve its caller once without
replaying the loader. The advanced Store exposes `reserve` for conditional work.
A reservation reports `Stored`, `Delivered` or `Rejected` on adoption and a
boolean on revocation. The immediate `store.adopt` helper reports retention.
Use `store.mutations` to check the outcome of set, update and expire.
Set and update return a boolean. A missing or stale base returns false.
An unreadable base fails with `CacheStorageError`. Expiry returns `Some(keys)` for
an accepted batch, including an empty match, and `None` for rejection.
Atomic publication failures reach the Effect error channel. Text stores can
only acknowledge a local change. The original convenience methods discard
these acknowledgements.

Four negative controls in `cache-interleavings.test.ts` exercise the limits
of text storage. Two sessions can both acknowledge writes against one revision.
A delayed write can restore old bytes, which a cold reader must reject.
`atomic-storage.test.ts` gates the first
writer immediately before commit and covers those cases, stale dependencies,
read validation, failure and event ordering. Run `npm run build:framework`
and `npm run qa:cache` to repeat the races in two tabs and inject a failure
on the second IndexedDB write in Chromium and WebKit.

## Release gates

Preparation is interruptible up to submission. A read-only validation remains
interruptible throughout. Once a write is submitted, the session waits for
acknowledgement and completes the local transition and event together.
A rotation before submission rejects the old batch. A batch already submitted
can finish in its original partition. A closed session never notifies the new
one. Tests pause preparation and acknowledgement with Deferred barriers.

Hydration decisions belong to the session that started them. This also applies
when two partitions both have an empty revision. Only a delivery-only session
can use a shipped value once after declining retention. A rejected batch in a
retaining session falls back to the reader. Explicit history snapshots can
restore a resource under `Cache.none` while the cache itself stays empty.

The browser suite suspends Web Storage events until a warm projection has
been read and then replays them. IndexedDB repeats the same scenario without
notifications. The SharedStorage model covers two sessions, one key, one tag,
two writes and two expiries. The three original controls isolate a stale
install, a missing revision comparison and split publication. The
[encoding control](coherence/SharedStorage_late.cfg) adds suspension during
conditional adoption and detects an answer borrowing a later tag epoch.

The atomic memory test counts reads for a warm chain of adopted string values
with one input per link. A single validation batch compares each distinct key
again. For IndexedDB each preparation read opens a readonly transaction, then
one final transaction performs the comparisons. These are operation counts,
not latency measurements.

| Input links | Preparation reads | Checks in the validation batch |
| ----------- | ----------------: | -----------------------------: |
| 0           |                 2 |                              2 |
| 1           |                 5 |                              5 |
| 4           |                14 |                             14 |
| 10          |                32 |                             32 |

## Why these boundaries

In Effect 4.2.1 a shared TxRef can arbitrate local writers. An Effect transaction
cannot undo a KeyValueStore write. The default KeyValueStore.modify reads then
writes, and separate PersistedCache instances can retain different values.
TxReentrantLock failed the concurrent promotion and writer progress probes.
RcRef released a pending acquisition on the last departure. FiberMap can replace
the timer for that exact fiber while Scope owns teardown.

The first increment still allows a writer between a final check and a text-store
write. It also replaces a cheap warm lookup with reads of relevant storage
metadata and reachable stored inputs. Measure that cost before adding a fast path.

## First increment measurements

The original interleaving suite had 14 counterexamples in 17 cases. Nine are now
ordinary regressions. The expanded suite has 29 cases. With all expected-failure
markers removed in an isolated copy, three runs each produced 24 passes and
the same five assertion failures. Four involve conditional writes or split payload
publication across sessions. One covers a shared sibling during lock promotion.

A counting KeyValueStore over the memory layer measured the second warm read of
a chain of adopted string values. Each key had no tags and at most one input.
These are calls to get, without a latency measurement.

| Input links | Before | First increment |
| ----------- | -----: | --------------: |
| 0           |      1 |               2 |
| 1           |      1 |               5 |
| 4           |      1 |              14 |
| 10          |      1 |              32 |

A shared adapter should read compact revision metadata in a consistent snapshot.
A fast path may skip this work only with a proof that covers all relevant writers,
including adoption and revocation. The old global expiry token missed both.
