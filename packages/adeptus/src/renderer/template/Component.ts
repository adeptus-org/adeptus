import { Boolean as Bool, Context, Effect, Option, Stream, SubscriptionRef } from "effect"
import { aborted } from "../../core/effect/signals"
import { followAfter } from "../view/Followers"
import { heldNow, resolveUses } from "../view/ViewServices"
import type { Follows, HeldBy, Now, Resolved, Uses, UsesOf } from "../view/ViewServices"
import { inspectedValue } from "./Inspect"
import { KeptDrawing } from "./Kept"
import { definitionOf, hostDefinition, nestedOwner } from "./Identity"
import { localCells, type LocalState } from "./LocalState"
import type { Component, TemplateRoot, TemplateElement } from "./Nodes"
import type { TemplateUI } from "./Template"
import type { Following } from "./Description"

/** The renderer's service context is private to a mounted view. */
export const levelOf = Symbol("adeptus/template/level")

/** Draws the nearest component with local state again. For an object that state holds and that
 * changes by itself, such as an @adeptus/ui control disabled by the fieldset around it: read
 * it from the `ui` a component draws with, as `ui[redrawOf]`.
 *
 * @since 0.6.1
 * @category Components
 */
export const redrawOf = Symbol("adeptus/template/redraw")

/** A ref as an element follows it: told of each value after the one it was drawn
 * with, until the element is a component's no longer. */
const following =
  <A>(ref: SubscriptionRef.SubscriptionRef<A>, drawn: A): Following =>
  (tools, changed, until, drawNow) => {
    const changes = followAfter(tools.services, ref, drawn, until, changed, drawNow)
    if (Option.isSome(changes)) {
      tools.run(
        Effect.raceFirst(
          Stream.runForEach(changes.value, () => Effect.sync(changed)),
          aborted(until),
        ),
      )
    }
  }

type ComponentKey = { readonly key?: string | number }
/** A draw cannot require a prop that the renderer consumes before the call. */
type ComponentInput<P> = P & ComponentKey & (P extends { readonly key: unknown } ? never : unknown)

const withoutKey = <P>(props: P & ComponentKey): P => {
  return Bool.match(Object.hasOwn(props, "key"), {
    onFalse: () => props,
    onTrue: () => {
      const values = { ...props }
      Reflect.deleteProperty(values, "key")
      return values
    },
  })
}

/**
 * A component: a part of a template that declares the services it uses, by name, and
 * is handed them as it is drawn. The services are the level's it is drawn in: what a
 * layout above its page provides (`provides`, its guards) or the app does. Calling it
 * returns its nodes, marked with what it uses, and whatever the nodes it draws use: a
 * page that draws it under no layout that provides them does not compile, wherever the
 * component sits in the page (`WebRouter.define`).
 *
 * ```ts
 * const CompareButton = Page.component({ uses: { compare: CompareOpen } },
 *   (props: { label: string }, { compare }, ui) =>
 *     ui.el("button", { on: { click: () => compare.toggle } }, props.label))
 *
 * Page.template(product, (page, ui) => ui.el("main", {}, CompareButton(ui, { label: "Compare" })))
 * ```
 *
 * It is drawn with the `ui` of the template it is in, given first: nothing says which
 * level it is drawn in but that.
 *
 * An optional `name` identifies this component in the inspector and redraw overlay.
 * With `follows(services, props)`, it selects the refs to draw using the same props
 * as the draw, without the renderer's key. A change of props selects the new refs.
 * When a ref changes, the component is drawn again by itself:
 * its own element and what is under it, nothing else of its page. Nothing is followed
 * that it does not name, and nothing is derived: what it draws is a function of its
 * props, its services and those values.
 *
 * ```ts
 * const Link = Page.component({
 *   uses: { status: RouterStatus },
 *   follows: ({ status }, { href }: { href: string }) => ({ link: status.link(href) }),
 * }, ({ href }, _services, ui, { link }) =>
 *   ui.el("a", { href }, link._tag === "Loading" ? "Loading…" : href))
 * ```
 *
 * `state(props)` initializes private state once per mount, from the props of its first
 * draw without the renderer's key: `state: ({ id }: Row) => Button.local({ id: "vote-" + id })`
 * gives each row a control id of its own. Annotate them there: the draw infers them.
 * Props that change later reach the draw but do not initialize the state again: give the
 * call another key for that. The draw sees a snapshot at
 * `ui.state.value`. Return `ui.state.set(value)` or `ui.state.update(fn)` from an
 * event to change it. A key on the call replaces sibling position for identity.
 *
 * A keyed component without `state`, called again in the same mounted page with the
 * very same props (each compared by identity) and following the same values, is not
 * drawn again: its last root is kept, and with it its description and its elements.
 * So a long list whose rows are keyed components given the row objects draws again only
 * the rows given anew. The draw must read nothing but its props, services and followed
 * values, as above.
 *
 * Its element stays while it is drawn again, as any element of a template described
 * again does: only what changed of it is written. It draws no resource's region
 * (`ui.stream`), which a page's own template does.
 *
 * @since 0.1.0
 * @category Components
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 *
 * const Counter = Page.component({ state: () => 0 }, (_props: {}, _services, ui) =>
 *   ui.el("button", { type: "button", on: { click: () => ui.state.update((n) => n + 1) } },
 *     `Clicked ${ui.state.value} times`))
 *
 * export const home = Page.define({
 *   path: "/",
 *   view: (_, ui) => ui.el("main", {}, Counter(ui, {})),
 * })
 * ```
 */
export function component<S, const U extends Uses = {}, F extends Follows<F> = {}, P = {}, N = never, CN = never>(
  spec: {
    readonly name?: string
    readonly uses?: U
    readonly state: (props: P) => S
    readonly follows?: (services: Resolved<U>, props: P) => F
  },
  draw: (
    props: P,
    services: Resolved<U>,
    ui: TemplateUI & { readonly state: LocalState<S> },
    now: Now<F>,
  ) => TemplateRoot<N, CN>,
): (ui: TemplateUI, props: ComponentInput<P>) => Component<N | UsesOf<U>, CN>
export function component<const U extends Uses, F extends Follows<F>, P = {}, N = never, CN = never>(
  spec: { readonly name?: string; readonly uses: U; readonly follows: (services: Resolved<U>, props: P) => F },
  draw: (props: P, services: Resolved<U>, ui: TemplateUI, now: Now<F>) => TemplateElement<N, CN>,
): (ui: TemplateUI, props: ComponentInput<P>) => TemplateElement<N | UsesOf<U>, CN>
export function component<const U extends Uses, P = {}, N = never, CN = never>(
  spec: { readonly name?: string; readonly uses: U },
  draw: (props: P, services: Resolved<U>, ui: TemplateUI) => TemplateElement<N, CN>,
): (ui: TemplateUI, props: ComponentInput<P>) => TemplateElement<N | UsesOf<U>, CN>
export function component<const U extends Uses, F extends Follows<F> = {}, P = {}, N = never, CN = never>(
  spec: { readonly name?: string; readonly uses: U; readonly follows?: (services: Resolved<U>, props: P) => F },
  draw: (props: P, services: Resolved<U>, ui: TemplateUI, now: Now<F>) => TemplateRoot<N, CN>,
): (ui: TemplateUI, props: ComponentInput<P>) => TemplateRoot<N | UsesOf<U>, CN>
export function component<U extends Uses, F extends Follows<F>, P, N, CN, S>(
  spec: {
    readonly name?: string
    readonly uses?: U
    readonly state?: (props: P) => S
    readonly follows?: (services: Resolved<U>, props: P) => F
  },
  draw:
    | ((props: P, services: Resolved<U>, ui: TemplateUI, now: Now<F>) => TemplateRoot<N, CN>)
    | ((
        props: P,
        services: Resolved<U>,
        ui: TemplateUI & { readonly state: LocalState<S> },
        now: Now<F>,
      ) => TemplateRoot<N, CN>),
) {
  const definition = {}
  const host = hostDefinition(definition)
  const cells = Option.map(Option.fromUndefinedOr(spec.state), localCells)
  // The overloads pair a local initializer with a draw that receives its state.
  const plain = (
    _render: typeof draw,
  ): _render is (props: P, services: Resolved<U>, ui: TemplateUI, now: Now<F>) => TemplateRoot<N, CN> =>
    spec.state === undefined
  return (ui: TemplateUI, given: ComponentInput<P>): TemplateRoot<N | UsesOf<U>, CN> => {
    const { services: level, inspecting } = ui[levelOf]
    const services = resolveUses(spec.uses, level)
    const props = withoutKey<P>(given)
    const value = inspecting ? inspectedValue(props) : undefined
    const select = (input: P) => {
      const refs = spec.follows?.(services, input)
      const names = Object.keys(refs ?? {}).filter(
        (key): key is Extract<keyof F, string> => refs !== undefined && key in refs,
      )
      return { input, refs, names }
    }
    let selected = select(props)
    // The enclosing component's local state is private even when ui is passed on.
    const tools = Bool.match("state" in ui, {
      onFalse: () => ui,
      onTrue: () => {
        const clean = { ...ui }
        Reflect.deleteProperty(clean, "state")
        return clean
      },
    })
    const rootOf = (el: TemplateElement<N, CN>): TemplateElement<N, CN> => ({
      ...el,
      [definitionOf]: host(el[definitionOf], given.key),
      attrs: given.key === undefined ? el.attrs : { ...el.attrs, key: given.key },
    })
    const render = (
      paint: (props: P, ui: TemplateUI, now: Now<F>) => TemplateRoot<N, CN>,
      local?: Following,
      boundary?: Component<N, CN>,
    ): TemplateRoot<N, CN> => {
      const reactive = selected.refs !== undefined || local !== undefined
      const inner: TemplateUI = reactive
        ? {
            ...tools,
            // A page may project regions into a component but the component cannot own them.
            stream: (resource, branches, attrs) => tools.stream(resource, branches, attrs).madeByComponent(),
          }
        : tools
      const again = (): TemplateRoot<N, CN> => boundary ?? rooted()
      const bind = (drawn: TemplateElement<N, CN>, now: Now<F>): TemplateElement<N, CN> => {
        const root =
          value === undefined
            ? rootOf(drawn)
            : {
                ...rootOf(drawn),
                inspected: {
                  ...drawn.inspected,
                  component: {
                    name: spec.name ?? draw.name,
                    uses: Object.keys(spec.uses ?? {}),
                    getProps: value.current,
                    getOriginalProps: value.original,
                    hasPropOverride: value.active,
                    setProps: value.set,
                    resetProps: value.reset,
                    getFollows: () => heldNow(selected.refs),
                    setFollow: (name: string, next: unknown) => {
                      const { refs, names } = selected
                      const key = names.find((key) => key === name)
                      const ref: unknown = key === undefined ? undefined : refs?.[key]
                      return SubscriptionRef.isSubscriptionRef(ref) ? SubscriptionRef.set(ref, next) : Effect.void
                    },
                    drawAgain: again,
                  },
                },
              }
        // A transparent wrapper can draw a live child as its own root.
        const nested = drawn.live
        if (!reactive && !nested) return root
        const { refs, names } = selected
        const follows = refs ? names.map((name) => following<HeldBy<F[typeof name]>>(refs[name], now[name])) : []
        if (local) follows.push(local)
        if (nested) follows.push(...nested.follows)
        return { ...root, live: { follows, again } }
      }
      const rooted = (): TemplateRoot<N, CN> => {
        // An inspector can replace the props without calling the component again.
        if (value && !Object.is(value.current(), selected.input)) selected = select(value.current())
        const now = heldNow(selected.refs)
        const next = paint(selected.input, inner, now)
        if (next._tag === "Element") return bind(next, now)
        return {
          _tag: "Component",
          definition,
          key: given.key,
          draw: (owner) => bind(next.draw(nestedOwner(owner, next)), now),
        }
      }
      return rooted()
    }
    if (plain(draw)) {
      const drawn = () => render((props, inner, now) => draw(props, services, inner, now))
      // What it draws is a function of its props, its services and what it follows:
      // a keyed one given the very same values draws the very same root, kept by its mount.
      // Not while an inspector may replace its props.
      const key = given.key
      if (key === undefined || value !== undefined) return drawn()
      return Option.match(Context.get(level, KeptDrawing), {
        onNone: drawn,
        // The refs themselves too: the root it drew follows those it was drawn with.
        onSome: (drawing) => drawing.component(definition, key, [props, selected.refs, heldNow(selected.refs)], drawn),
      })
    }
    const get = Option.getOrThrow(cells)
    const boundary: Component<N, CN> = {
      _tag: "Component",
      definition,
      key: given.key,
      draw: (token) => {
        const cell = get(token.cell, value?.current() ?? props)
        const result = render(
          (props, inner, now) =>
            draw(props, services, { ...inner, state: cell.snapshot(), [redrawOf]: cell.redraw }, now),
          cell.follow,
          boundary,
        )
        if (result._tag === "Component") return result.draw(token)
        token.child = undefined
        return result
      },
    }
    return boundary
  }
}
