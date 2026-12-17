# Cache publication

A revision identifies a state of one key. A reservation authorizes one attempt
to replace it. The [publication invariants](../cache-coherence.md#publication-contract-after-the-audit-of-073be0a2)
cover revision lifetime, evidence capture, dependency identity, invalidation,
family evidence, storage errors and physical addresses.

## Advanced Store API

Acquire the reservation before starting asynchronous preparation. Include
the names of known inputs even when these have no current value.

```ts
import { Effect, Schema } from "effect"
import { Store } from "@adeptus/core/advanced"

export const acceptLesson = (receive: Effect.Effect<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const store = yield* Store.Store
      const tags = ["catalog"]
      const reservation = yield* store.reserve("lesson", { tags })
      const value = yield* receive
      return yield* reservation.adopt(value, {
        schema: Schema.String,
        lifetime: { freshFor: 60000, usableFor: null },
      })
    }),
  )
```

- `Stored` means the cache kept the answer. Text storage acknowledges local
  acceptance only.
- `Delivered` permits a single delivery with `Cache.none`, which keeps no payload.
- `Rejected` requires a client read or the caller's conflict policy. Replaying
  the same response with a fresh reservation would defeat invalidation.
- A failed storage observation or atomic commit uses the typed
  `CacheStorageError` channel. Defects and interruption retain their meaning.

Use `reservation.revoke(observed)` for private responses. It returns a boolean.
Only one terminal call may start. A scope exit, cancellation or generation
change fences a pending attempt. A submitted atomic write finishes its
acknowledgement and local transition under the interruption mask. A departing
reader may suppress delivery after that point.

`reservation.check` is an early discard test. Publication independently
validates its proof. `store.version(key)` remains useful for inspection and
`reservation.version` identifies the snapshot a pending private answer hides.
Neither string authorizes a write. The old `ifVersion` option and
`store.revoke(key, version)` are removed. The immediate `store.adopt` helper
opens its own scope and reports retention as a boolean. Its observation
interval starts when that Effect runs.

## Ownership

```text
Router                                  Loads
  | pending frame or inline decision      | producer registered
  | scope through shared decode            | one scope per attempt
  v                                        v
Shipments                                  Starts / Landings
  | original revision, stamps, inputs      | loader observations
  +------------------+---------------------+
                     v
             prepare application data
                     |
             Publication.commit
                     |
          validate and apply one plan
                     |
         local state -> PubSub -> readers
```

The router owns navigation readiness, source element feedback, binding
consent, history and render identity. A cache commit cannot commit a
navigation. Queries, pages, actions and typed views gain no new environment
requirement. DevTools observes accepted transitions through the existing
journal and inspector. Reservations stay out of history and telemetry.

| Boundary                             | Responsibility                                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/cache/Reservation.ts`          | Register cleanup with `Effect.acquireRelease`. Claim a terminal operation with `Ref.modify` and release once.                                                    |
| `core/router/firstscreen`            | Reserve before inline decode. Fork a child scope per pending key. A buffered frame survives EOF until a compatible reader binds or the reservation is abandoned. |
| `core/store/Read.ts`                 | Scope each producer attempt after registration. Keep nested inputs live through the parent decision. Close before retrying.                                      |
| `cache/session/Starts.ts`            | Associate the current producer's evidence with the entry. Only its tick can consume or release that proof. Follow only an exact local projection retirement.     |
| `Shipments.ts` and `Mutations.ts`    | Observe known inputs before codecs, check contracts, prepare values and run each update callback at most once.                                                   |
| `Publication.ts`                     | Compare a held base or a prepared observation. Only unconditional writes and expiry can repeat storage preparation.                                              |
| `Durable.ts` and `storage/Atomic.ts` | Encode addresses, parse records, preserve typed errors and stage the read and write sets.                                                                        |

## Lifetime and invalidation

Private memory reads revisions from the same session state as the values.
Its layer has no text adapter. Collection discards idle bytes while preserving
the revisions, tags and dependency edges reachable from outstanding
reservations. The final release allows a later sweep to reclaim that metadata.
`Cache.none` pins the known inputs with the existing reader counts and compares
their revisions for `check`, `adopt` and `revoke`. It never retains the payload. Shared durable history
outlives a session sweep. `Cache.memoryStorage` remains an explicitly
shareable text store for `Cache.over`.

The [two-key model](VersionCompatibility.tla) records why unscoped write
permissions were removed. Forgetting a revision can restore an obsolete
string. Advancing a shared absence counter can reject work on an unrelated
key. Scoped comparisons avoid both cases without permanent tombstones or a
global collection counter.

Conditional preparation carries a key revision, expiry stamps and exact
input observations. The original tags and query families remain effective when
the shipment adds tags or omits them. The final check uses the names from
preparation. Local checks also cover inputs made stale without a revision change.
For newly discovered tags a marker brackets observation. A reusable late
response with an unproved input falls back to a client read. A private
one-shot answer can subscribe to local invalidations without producing
a reusable projection. Client observations cannot determine whether a
server computed an answer before a write that predates reservation.

Invalidation builds a reverse index for one batch. Each reusable edge
belongs to a consumer revision and identifies the exact input revision.
A stale edge stops traversal there. A second current path can still reach
the same consumer. The admitted keys drive both retirement and notification.
A shared atomic adapter validates the transaction's read set before applying
the entire plan. Warm and cold readers revalidate even without notifications.

## Query family observations

A reservation with `queries: ["items"]` observes every member. The graph
represents this as one input named `query-family:items`, the same edge used by a
shipped projection with concealed arguments. A change to item A reaches
exact readers of A and observers of items. A reader of B with the ordinary
`query-family:items` expiry tag remains current. Explicit family expiry reaches both.
The [graph model](ReservationGraph.pcal) covers both directions.

Durable storage keeps a distinct family revision under the `family` address
kind. The atomic adapter advances every marker in the batch once, including
the partition marker when needed. Only observers compare the family revision.
Concurrent writes of different members can therefore both succeed. Local
ticks track member changes separately from direct expiry. One-shot delivery
uses the same dependency closure on replacement, revocation and expiry.

### Identity and circular inputs

The family named `products:2026` has identity `query-family:products:2026`.
The entry of `products` with argument `2026` keeps the key `query:products:2026`.
Only entry keys contain serialized arguments. Route keys reserve both prefixes.

A target cannot observe its own key or its entire family as an input.
That would advance a revision the result relies on. A circular adoption
returns `Rejected` and preserves the previous value. The atomic planner also
rejects a dependency that would be retired transitively by the same batch.
Use an independent key for a summary across the whole family.

### Family validity with a cold writer

A session that has never read a member can change its source. Every atomic
publication registers the current dependencies in both directions. The
[planner](../../packages/adeptus/src/cache/storage/Graph.ts) walks from changed
versions and expiry names to consumers, then from affected members to family
observers. It walks the previous graph before unlinking retired edges and
installing replacements. Empty rows are deleted. The index holds names only.

Only direct mutations seed shared invalidation. The planner advances each
indirect consumer's revision and deletes its payload and evidence in the
same commit that detaches its edges. An older session may still remember
those edges. Its local traversal can update observers, but cannot submit
them as additional invalidations. A second change to a detached input
therefore leaves a newly published family projection alone.

Each row read, including absence, joins the transaction checks. A concurrent
registration forces a new plan or a conflict. A conditional operation may
recompute the graph up to three times with the original checks, encoded bytes
and result. A changed application revision still rejects the batch. The
planner reads each visited row once per attempt. A widely shared tag or input
can increase write latency, storage and contention. Ordinary reads still
compare the family marker without enumerating its members.

Memory and one-shot sessions expand live evidence roots through each observed
family to its members, their tags and their own inputs. A sweep indexes local
members only when it reaches a family. It can evict member payloads while a
reservation is open and reclaim idle evidence after the last observer leaves.

## Storage and verification

Text storage starts cold under a separate prefix. Frame each identity by its
decimal UTF-16 length, followed by the identity, kind and opaque logical name.
For example, `adeptus-v3:0::value:version:lesson` and
`adeptus-v3:0::version:lesson` cannot alias. Old bytes remain untouched and can
occupy quota. Tabs using different formats cannot invalidate each other.
Atomic storage starts cold under `atomic-v3:`. Earlier formats cannot distinguish
all family names from entry keys. The cache leaves those bytes untouched.
Text-only adapters cannot guarantee propagation through a cold writer.

With `everystate` on PATH, run `npm run qa:specs` to translate the PlusCal algorithms and check the bounded models and their counterexamples.
The runtime suites `family-revisions.test.ts`, `family-retention.test.ts`, `reservation-graph.test.ts`, `reservation-lifetime.test.ts`, `cache-publication-races.test.ts` and
`hydration-publication.test.ts` cover the storage, session and router
boundaries. Run `npm run build:framework` before `npm run check`,
`npm run test:memory`, `npm run qa:cache` and the consumer checks.
Four text-only cross-writer races remain expected failures. Use atomic
storage where cross-tab compare-and-set is required.
