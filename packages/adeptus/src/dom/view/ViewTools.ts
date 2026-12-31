import * as ActionState from "../../core/router/actions/ActionState"
import { Boolean as Bool, Cause, Context, Effect, MutableRef, Option, Stream, SubscriptionRef } from "effect"
import { redrawFailed } from "../../core/cache/CacheKey"
import type { ScreenId } from "../../core/Ids"
import { synchronously } from "../../core/effect/synchronous"
import { hrefIn } from "../../core/route/Route"
import type { AnyRoute } from "../../core/route/Route"
import type { Router } from "../../core/router/Router"
import { followAfter } from "../../renderer/view/Followers"
import { RouterStatus } from "../../renderer/view/NavigationServices"
import { pageInfoOf, viewSwaps, whenPlaced, withLifetime } from "../../renderer/view/View"
import type { SubmitStatus } from "../../renderer/view/View"
import { Dom } from "../Dom"
import type { ViewTools } from "../DomView"
import { lifetime } from "./Lifetime"
import type { Lifetime } from "./Lifetime"
import { oncePlaced, watching } from "./ViewListeners"
import type { Listeners, Watch } from "./ViewListeners"
import { actionStatus, linkStatus, submitStatus } from "./ViewStatus"

/** What each view is handed: the router's tools, with the document of `Dom`. */
export const toolsFor = /*#__PURE__*/ Effect.fnUntraced(function* <Rt extends AnyRoute>(
  router: Pick<
    Router<Rt>,
    | "tree"
    | "retryResource"
    | "navigate"
    | "back"
    | "forward"
    | "urlAt"
    | "link"
    | "snapshot"
    | "store"
    | typeof redrawFailed
  > & {
    readonly services: Context.Context<RouterStatus>
  },
  run: (job: Effect.Effect<unknown, unknown>, options?: Effect.RunOptions) => unknown,
) {
  const dom = yield* Dom
  const status = Context.get(router.services, RouterStatus)
  /** Runs what a view asks for. Nobody waits for its fiber, so its failure (a change
   * that throws, say) is logged instead of lost. */
  const ask = (message: string, effect: Effect.Effect<unknown, unknown>, options?: Effect.RunOptions) =>
    run(
      Effect.tapCauseIf(
        effect,
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) => Effect.logError(message, cause),
      ),
      options,
    )
  /** `page`: the screen a page's view is drawn for. A layout or a frame has none: it stays
   * from one screen to the next, and is part of the one on display. */
  const tools = (
    href: string,
    own: Listeners<Rt>,
    page = Option.none<ScreenId>(),
    signal = own.lifetime.signal,
  ): ViewTools => {
    /** Until the view ends, or the element these tools were handed to, or `until`. */
    const during = (until?: AbortSignal) =>
      lifetime(own.lifetime.signal, [signal, ...Option.toArray(Option.fromNullishOr(until))])
    const whole = during()
    /** A watch is told now and at each state after, while it lasts. One that has
     * ended is never told. */
    const follow = (watch: Watch<Rt>, life: Lifetime = whole) =>
      life.while(() => {
        own.watches.add(watch)
        watch.tell(router.snapshot())
        life.onEnd(() => {
          own.watches.delete(watch)
        })
      })
    /** An Effect of the view's, interrupted when what it is for ends. Passing `signal`
     * directly avoids a `raceFirst` fork so synchronous setup runs in the current tick. */
    const whileLasts = (life: Lifetime, message: string, effect: Effect.Effect<unknown, unknown>) =>
      life.while(() => {
        ask(message, effect, { signal: life.signal })
      })
    // The address of the screen on display, as it is asked for: the same URL while the
    // screen stays at it. A view drawn before its screen is published reads its own.
    const at = MutableRef.make(new URL(href, dom.base()))
    const here = (): URL => {
      const shown = new URL(router.snapshot().screen.href, dom.base())
      return Bool.match(shown.href === MutableRef.get(at).href, {
        onTrue: () => MutableRef.get(at),
        onFalse: () => MutableRef.setAndGet(at, shown),
      })
    }
    const listen: ViewTools["follow"] = (ref, listener, options) => {
      // Told now, as every listener of a view's is, and then each value after it.
      const now = SubscriptionRef.getUnsafe(ref)
      const life = during(options?.until)
      life.while(() => listener(now))
      const died = "A listener a view follows a service with died"
      // Told in the step that sets a ref the router keeps; a listener that throws is
      // reported, never thrown into the router's publication.
      const changes = followAfter(router.services, ref, now, life.signal, (value) =>
        life.while(() => {
          ask(
            died,
            Effect.sync(() => listener(value)),
            { signal: life.signal },
          )
        }),
      )
      if (Option.isSome(changes)) {
        whileLasts(
          life,
          died,
          Stream.runForEach(changes.value, (value) => Effect.sync(() => listener(value))),
        )
      }
    }
    return {
      [withLifetime]: (until) => tools(href, own, page, until),
      [whenPlaced]: (run) => oncePlaced(own, run),
      [viewSwaps]: (swap) => {
        own.swaps.push(swap)
      },
      // After the step it threw in, which may be the router's own publication. The
      // outlet's: it ends the view that asked.
      [redrawFailed]: (error) => {
        const screenId = Option.getOrElse(page, () => router.snapshot().screen.screenId)
        run(Effect.andThen(Effect.yieldNow, router[redrawFailed](error, screenId)))
      },
      get url() {
        return here()
      },
      document: dom.document,
      signal,
      services: router.services,
      submitState: (element, listener: (state: SubmitStatus) => void) => {
        follow(
          watching((state) => {
            const sent = Option.fromNullishOr(ActionState.of(state, element))
            const shown = actionStatus(sent)
            return {
              // The run it is about, by its id: a second one that goes the same way is said again.
              key: { shown, run: Option.getOrNull(Option.map(sent, (run) => run.id)) },
              said: submitStatus(shown, element),
            }
          }, listener),
        )
      },
      actionState: (route, intent, listener) => listen(status.action(route, intent), listener),
      linkState: (to, listener, options) => {
        follow(
          watching((state) => {
            const shown = linkStatus(router.link(state, to, options?.key))
            return { key: shown, said: shown }
          }, listener),
          during(options?.until),
        )
      },
      navigate: (to, navigateOptions) => run(Effect.ignore(router.navigate(to, navigateOptions))),
      back: () => run(router.back),
      forward: () => run(router.forward),
      // Asked by a view's own code, synchronously: the history reads it at once.
      urlAt: (delta) => synchronously(router.urlAt(delta), () => Option.none()),
      // The tree's own, for any route: one it does not mount is said when it runs.
      href: hrefIn.bind(undefined, router.tree),
      onPage: (listener) =>
        whole.while(() => {
          const tell = (page: Parameters<typeof listener>[0]) => listener(page)
          own.pages.add(tell)
          whole.onEnd(() => {
            own.pages.delete(tell)
          })
          listener(pageInfoOf(router.snapshot().screen))
        }),
      beforePage: (listener) =>
        whole.while(() => {
          const tell = (page: Parameters<typeof listener>[0]) => listener(page)
          own.leaves.add(tell)
          whole.onEnd(() => {
            own.leaves.delete(tell)
          })
        }),
      retryResource: (query, args) =>
        whole.while(() => {
          // Its key may take a while to say: asked again by then, the view may be gone.
          ask(
            "A view could not retry its resource",
            Effect.flatMap(query.keyOfEffect(args), (key) =>
              Effect.when(router.retryResource(key), Effect.sync(whole.lasts)),
            ),
          )
        }),
      follow: listen,
      run: (effect) => whileLasts(whole, "An Effect a view ran died", effect),
      store: {
        update: (key, change) => ask("A view's change to the cache failed", router.store.update(key, change)),
        invalidate: (key) => ask("A view's invalidation failed", router.store.invalidate(key)),
      },
    }
  }
  return tools
})
