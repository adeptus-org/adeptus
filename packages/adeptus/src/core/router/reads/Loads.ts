import { Array as Arr, Boolean as Bool, Context, Effect, Match as Matching, Option, Schema } from "effect"
import * as FetchStatus from "../../inspector/FetchStatus"
import { ForScreen } from "../../loads/Execution"
import { readPlan } from "../../loads/Plan"
import { planAt } from "./Plan"
import { fromPorts } from "../../store/Store"
import type { CacheRead } from "../../store/Store"
import type { VersionedRead } from "../../cache/CacheLookup"
import { asLoadError } from "../screen/Failures"
import type { ReadContract } from "../../ResultContract"
import type { KeyRead } from "./Shapes"
import { dataCodecOf } from "./Queries"
import { Lifetimes, owned } from "../session/Generations"
import { BranchServices } from "../session/Branches"
import { currentOperation } from "../../journal/OperationContext"
import { JournalWriter } from "../../journal/Writer"
import * as Json from "../../journal/Json"
import { ChaosError, RouterChaos } from "../../inspector/Chaos"
import { RecordedAnswers } from "../../replay/Answers"
import type { Found, LoadErrorData } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

// How a route's address and a resource's key are read through the store: the one cache.

interface ReadOptions {
  readonly observe?: (execution: symbol) => void
  readonly initial?: ReadContract | undefined
  /** Warms the store for a screen nobody asked for yet. */
  readonly preload?: boolean
}

/** How the engine reads a key or an address through the store. */
export interface Loads {
  /** Reads a key through the store, with the loader's services and an abort signal for
   * it, and its failures as the route's typed load errors. */
  readonly readKey: (read: KeyRead, force: boolean, preload?: boolean) => Effect.Effect<VersionedRead, LoadErrorData>
  /** Reads a match's own data at an address (with a form's fields, for an action's
   * reload), forced past what the store holds or not. */
  readonly read: (
    found: Found,
    url: URL,
    formData: Option.Option<FormData>,
    force: boolean,
    options?: ReadOptions,
  ) => Effect.Effect<CacheRead, LoadErrorData>
}

/** Reads a route's data and its resources' keys through the store, each load with its
 * level's services and the scopes it borrows held until it ends. */
export const make = /*#__PURE__*/ Effect.gen(function* () {
  const store = yield* fromPorts
  const { generation } = yield* Lifetimes
  const { runLoad, branchesOf, borrow } = yield* BranchServices
  const journal = yield* JournalWriter
  const observeLoader = yield* FetchStatus.loader
  const answers = yield* RecordedAnswers
  const chaos = yield* RouterChaos
  /** Reads a key through the store, with the loader's services and an abort
   * signal for it, and its failures as the route's typed load errors. */
  const readKey = (read: KeyRead, force: boolean, preload = false): ReturnType<typeof readMade> =>
    Option.match(read.keyError, {
      onSome: Effect.fail,
      onNone: () => Effect.provideService(readMade(read, force), ForScreen, !preload),
    })
  const readMade = (read: KeyRead, force: boolean) => {
    const found = read.owner
    const owner = generation()
    // In a scope of its own, closed when the load ends: what the loader acquires is
    // released then, not when the router stops, and its signal is aborted with it.
    const task = runLoad(found, read.load)
    // A shared Store load may outlive its first reader. Hold the services
    // in the loader fiber itself until its last use.
    const load = Arr.match(branchesOf(found), {
      onEmpty: () => task,
      onNonEmpty: (leases) => owned(owner.scope, Effect.scoped(Effect.andThen(borrow(leases), task))),
    })
    return readPlan(store, read, load.pipe(Effect.catchIf(Schema.is(ChaosError), Effect.die)), force).pipe(
      Effect.catchCause(asLoadError(found.route.id)),
    )
  }

  const read = (
    found: Found,
    url: URL,
    formData: Option.Option<FormData>,
    force: boolean,
    { observe, initial, preload }: ReadOptions = {},
  ): Effect.Effect<CacheRead, LoadErrorData> => {
    const plan = planAt(store, found, url, formData)
    const { key } = plan
    const codec = dataCodecOf(found)
    const fallback = (signal: AbortSignal) => answers.missing?.(key) ?? plan.load(signal)
    /** What a replay recorded for this key, as its loader answered it then: in as long. */
    const recorded = (signal: AbortSignal) =>
      Option.match(answers.next(key), {
        onNone: () => fallback(signal),
        onSome: (answer) =>
          Effect.andThen(
            Effect.sleep(answer.millis),
            Matching.value(answer).pipe(
              // Stopped then: stopped now by whatever stops it again (a newer navigation).
              Matching.when({ outcome: "interrupted" }, () => Effect.never),
              Matching.when({ outcome: "failure" }, (failed) => Effect.fail(failed.error)),
              Matching.orElse((answered) =>
                Option.match(Option.fromUndefinedOr(answered.data), {
                  onSome: (data) => Json.decode(codec, data),
                  onNone: () => fallback(signal),
                }),
              ),
            ),
          ),
      })
    return readKey(
      {
        ...plan,
        evidence: {
          ...plan.evidence,
          onLoad: observe && (({ execution }) => observe(execution)),
          onJoin: ({ fiber, execution }) => {
            observe?.(execution)
            return journal
              .write({ _tag: "LoadJoined", route: found.route.id, key })
              .pipe(journal.operations.join(currentOperation(fiber)))
          },
        },
        // What it reads (a load of its own, or a query built from others): the store
        // hears it, so a later change to one of them makes this old, and it is
        // kept for no longer than they are (`no-store` in one: by nobody).
        load: (signal) => {
          const effect = recorded(signal)
          return journal.loader(
            { route: found.route.id, key },
            codec,
          )(({ wait, report }) => {
            const work = Bool.match(chaos.enabled, {
              onFalse: () => effect,
              onTrue: () => chaos.intercept("loader", found.route.id, key, wait)(effect),
            })
            return observeLoader(work, report)
          })
        },
      },
      force,
      preload,
    ).pipe(
      Effect.tap((answer) => {
        if (answer.source === "network") return Effect.void
        return journal.hit({ route: found.route.id, key }, answer, initial)
      }),
      journal.operations.load(key),
      Effect.withSpan(
        "Router.load",
        { attributes: { route: found.route.id, key, force } },
        { captureStackTrace: false },
      ),
    )
  }
  return KeyReads.of({ readKey, read })
})

/** How the engine reads a key or an address through the store: the one piece that runs
 * the app's loaders, with their services, built for this router only. */
export class KeyReads extends /*#__PURE__*/ Context.Service<KeyReads, Loads>()("adeptus/router/KeyReads") {}

/** Every read through this router's store, with the services of its branch. */
export const piece = /*#__PURE__*/ Wiring.piece(KeyReads, make)
