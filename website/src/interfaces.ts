import { version } from "./version"
import type { Article } from "./article-model"

export const interfaces: ReadonlyArray<Article> = [
  {
    slug: "components",
    title: "Components and state",
    summary: "Build a small voting board, flip its row order, and keep every vote attached to the right project.",
    group: "User interface",
    sections: [
      {
        id: "local-state",
        title: "Give each row a counter",
        body: "Create `src/vote.ts` in a fresh copy of the Quick start project. Always define a component once at module scope so Adeptus can recognize the same component across renders; each mounted instance gets its own isolated state.\n\nInside the render function, `state.value` is a snapshot for the current draw. Here it holds the count and the row's two `Button` handles from `@adeptus/ui/button`, which draw accessible native buttons inside `handle.render`. Event handlers return an Effect that Adeptus runs for you. Use `state.update` when the next value depends on the previous one, keeping the handles as they are, or `state.set` to replace the whole value. Keep the `state` initializer deterministic since both the server and browser execute it, and give each control an `id` of its own: `state` receives the props of the row's first draw, so each row names its buttons after its project. Annotate the props there, and the render function infers them.",
        file: "src/vote.ts",
        code: `import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"

type Row = { id: string, title: string }

export const Vote = Page.component(
  {
    name: "Vote",
    state: ({ id }: Row) => ({
      votes: 0,
      vote: Button.local({ id: "vote-" + id }),
      reset: Button.local({ id: "reset-" + id }),
    }),
  },
  ({ title }, _, ui) => {
    const { votes, vote, reset } = ui.state.value
    return ui.el("li", {},
      vote.render({}, () =>
        Button.Root(ui, vote, {
          attrs: { on: { click: () => ui.state.update(s => ({ ...s, votes: s.votes + 1 })) } },
        }, "Vote for ", title, " (", votes, ")")),
      reset.render({}, () =>
        Button.Root(ui, reset, {
          attrs: { on: { click: () => ui.state.update(s => ({ ...s, votes: 0 })) } },
        }, "Reset ", title)),
    )
  },
)`,
      },
      {
        id: "keyed-list",
        title: "Keep votes when the order changes",
        body: "Here, `Board` owns the sort direction while each `Vote` row owns its own count. Pass the parent template's `ui` handle as the first argument when calling a child component. By default, Adeptus matches siblings by position, so if you reverse a list without keys, the counts stay behind in the old slots. Giving each row a stable, unique `key` lets its state travel with it when the order changes.\n\nAdeptus consumes `key` internally, so `Board` also passes `id`, which `Vote` reads to name its buttons. Changing a key mounts a fresh instance, and removing a row cleans up its state.",
        file: "src/board.ts",
        code: `import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Vote } from "./vote"

type Project = { id: string, title: string }

export const Board = Page.component(
  {
    name: "Board",
    state: () => ({ reversed: false, reverse: Button.local({ id: "reverse-order" }) }),
  },
  ({ projects }: { projects: readonly Project[] }, _, ui) => {
    const { reversed, reverse } = ui.state.value
    const rows = reversed ? [...projects].reverse() : projects
    return ui.el("div", {},
      reverse.render({}, () =>
        Button.Root(ui, reverse, {
          attrs: { on: { click: () => ui.state.update(s => ({ ...s, reversed: !s.reversed })) } },
        }, "Reverse order")),
      ui.el("ol", {}, ...rows.map(row =>
        Vote(ui, { key: row.id, id: row.id, title: row.title })
      )),
    )
  },
)`,
      },
      {
        id: "page-template",
        subsection: true,
        title: "Connect the board to route data",
        body: "Replace `src/app.ts` to feed the route's data into `Board`. Templates and components build their view trees with three small helpers: `ui.el(tag, attrs, ...children)` for HTML, `ui.svg` for SVG, and `ui.when(condition, draw)` for conditional branches.",
        file: "src/app.ts",
        code: `import { Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"
import { Board } from "./board"

const home = Route.define({
  id: "home",
  load: () => Effect.succeed([
    { id: "a", title: "Atlas" },
    { id: "b", title: "Beacon" },
  ]),
})
const tree = Route.tree([{ path: "/", route: home }])
class Site extends Router.Service<Site>()("votes/Site", tree) {}

const ready = Page.template(home, (page, ui) =>
  ui.el("section", {},
    ui.el("h1", {}, "Project votes"),
    Board(ui, { projects: page.data }),
  )
)

export const app = WebRouter.define({
  router: Site,
  pages: { home: { views: { ready } } },
})`,
      },
      {
        id: "verify-state",
        subsection: true,
        title: "Check which state survives",
        body: "Run `npm run dev`. Vote twice for **Atlas**, then click **Reverse order**. Atlas moves to the bottom with both of its votes intact while Beacon stays at zero. Click **Reset Atlas** to clear only that row.\n\nReloading resets the board, which is exactly what you want for ephemeral UI state. Use local component state for temporary interactions, URL search parameters for shareable filters, and actions for writes that need to persist on a server.",
      },
      {
        id: "browser-refs",
        title: "Attach browser behavior with a ref",
        body: "When you need a real DOM element (to attach a `ResizeObserver`, measure layout, or wire up a third-party widget), declare a `Page.ref` at module scope. A ref reads its element and reports what it measured; the view draws the result. `watchWidth` hands the element's narrowness to the function it is bound with, and `tools.run` runs the Effect that function returns.\n\nRefs run only in the browser, and `Effect.acquireRelease` ensures the observer disconnects the moment the element leaves the page. Even better: any Effect service yielded inside `Page.ref` is tracked in a separate `ClientNeeds` type channel: `WebRouter.layer` requires it in the browser, while `ServerRouter.handler` *never* asks for browser-only services on the server. For imperative third-party widgets (charts, editors) that you want to command from event handlers, pair `Page.component` state with `Page.elementResource`.",
        file: "src/width.ts",
        code: `import { Effect } from "effect"
import { Page } from "@adeptus/core/web"

export const watchWidth = Page.ref<HTMLElement, (narrow: boolean) => Effect.Effect<void>>()(
  (element, narrow, tools) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = new ResizeObserver(([entry]) => {
          tools.run(narrow(entry.contentRect.width < 480))
        })
        observer.observe(element)
        return observer
      }),
      observer => Effect.sync(() => observer.disconnect()),
    )
)`,
      },
      {
        id: "draw-the-width",
        subsection: true,
        title: "Draw what the ref measured",
        body: "Replace `src/board.ts`. The list moves into `Rows`, a component whose state is whether it is narrow. Its `ol` binds `watchWidth` with `ui.state.set` and draws `data-narrow` from the state. A ref runs again only when its element or the value it is bound with changes, and `ui.state.set` stays the same function from one draw to the next, so the observer stays connected while you vote. Resize your window to see `data-narrow` come and go.",
        file: "src/board.ts",
        code: `import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Vote } from "./vote"
import { watchWidth } from "./width"

type Project = { id: string, title: string }

const Rows = Page.component(
  { name: "Rows", state: () => false },
  ({ rows }: { rows: readonly Project[] }, _, ui) =>
    ui.el("ol", { "data-narrow": ui.state.value, ref: watchWidth(ui.state.set) }, ...rows.map(row =>
      Vote(ui, { key: row.id, id: row.id, title: row.title })
    )),
)

export const Board = Page.component(
  {
    name: "Board",
    state: () => ({ reversed: false, reverse: Button.local({ id: "reverse-order" }) }),
  },
  ({ projects }: { projects: readonly Project[] }, _, ui) => {
    const { reversed, reverse } = ui.state.value
    return ui.el("div", {},
      reverse.render({}, () =>
        Button.Root(ui, reverse, {
          attrs: { on: { click: () => ui.state.update(s => ({ ...s, reversed: !s.reversed })) } },
        }, "Reverse order")),
      Rows(ui, { rows: reversed ? [...projects].reverse() : projects }),
    )
  },
)`,
      },
    ],
  },
  {
    slug: "ui",
    title: "Headless UI",
    summary:
      "Connect a keyboard-accessible switch from @adeptus/ui in a parent layout to a filtered list on its child page.",
    group: "User interface",
    sections: [
      {
        id: "install-ui",
        title: "Install the UI package",
        body: "The `app`, `spa` and `cloudflare` starters already install `@adeptus/ui` in `dependencies`. In other projects, install it at the same version as `@adeptus/core`. Its peers are `@adeptus/core` and `effect`, and it shares your app's copies of both. You can pull a single control from its own subpath like `@adeptus/ui/switch`, or import several from `@adeptus/ui`.",
        file: "Terminal",
        code: `npm install --save-prod --save-exact @adeptus/ui@${version}`,
        callout: {
          kind: "warning",
          body: "`@adeptus/ui` is experimental. Each control's state, ARIA, focus and keys come from `@ui-sdk/core`, a third-party Apache-2.0 library still in beta, pinned to one exact version (0.1.0-beta.25). `@adeptus/ui` chooses each part's element, wires it into templates and ties its lifetime to a `Scope`. Expect breaking changes until the SDK reaches 1.0.",
        },
      },
      {
        id: "control-lifetime",
        title: "Create one control per layout",
        body: "Every `@adeptus/ui` control exposes a handle that links its parts and manages focus and keyboard listeners. Creating that handle inside an Effect layer lets a layout own its lifetime, so the switch survives child navigations and cleans up automatically when the layout unmounts. Give each control a stable `id` so server rendering and hydration agree on the same attributes.\n\nHere a `SubscriptionRef` is the source of truth: the switch writes to it on toggle, and both the switch and the project list subscribe to it.",
        file: "src/controls.ts",
        code: `import { Context, Effect, Layer, SubscriptionRef } from "effect"
import { Switch } from "@adeptus/ui/switch"

const makeFilters = Effect.gen(function* () {
  const archived = yield* SubscriptionRef.make(false)
  const toggle = yield* Switch.make({
    id: "show-archived",
    checked: false,
    onCheckedChange: next => SubscriptionRef.set(archived, next),
  })
  return { archived, toggle }
})

export class Filters extends Context.Service<
  Filters, Effect.Success<typeof makeFilters>
>()("projects/Filters") {
  static readonly layer = Layer.effect(Filters, makeFilters)
}`,
      },
      {
        id: "follow-changes",
        subsection: true,
        title: "Draw the switch and the list",
        body: "Declare `uses` to request the `Filters` service and `follows` to subscribe to `filters.archived`. Adeptus passes the current value as the fourth argument and re-renders whenever it changes. Wrap every part of a controlled switch inside `toggle.render` so they read the same checked state, and include visible text so screen readers have an accessible name.\n\nPass HTML attributes (like `class`) under `attrs`, and control-specific inputs (like a tab's value) under `slotProps`. If you prefer an uncontrolled switch, pass `defaultChecked` and follow `toggle.tick` instead.",
        file: "src/views.ts",
        code: `import { Switch } from "@adeptus/ui/switch"
import { Page } from "@adeptus/core/web"
import { Filters } from "./controls"

const subscription = {
  uses: { filters: Filters },
  follows: ({ filters }: { filters: Filters["Service"] }) =>
    ({ checked: filters.archived }),
}

export const FilterSwitch = Page.component(
  { ...subscription, name: "FilterSwitch" },
  (_, { filters: { toggle } }, ui, { checked }) =>
    toggle.render({ checked }, () =>
      Switch.Root(ui, toggle, { attrs: { class: "filter" } },
        Switch.Thumb(ui, toggle, { attrs: { "aria-hidden": "true" } }),
        "Show archived",
      )
    ),
)

export const Projects = Page.component(
  { ...subscription, name: "Projects" },
  (_, _services, ui, { checked }) =>
    ui.el("ul", {},
      ui.el("li", {}, "Atlas"),
      ui.when(checked, () => ui.el("li", {}, "Beacon (archived)")),
    ),
)`,
      },
      {
        id: "provide-controls",
        subsection: true,
        title: "Provide the layer above both consumers",
        body: "Replace `src/app.ts` and keep the Quick start Vite config. Because `shell` provides `Filters.layer`, both the switch in the layout and the project list inside the outlet share the exact same instance. Need one instance per item instead? Put `provides: ({ params }) => Editor.layer(params.id)` on a detail page: switching query tabs keeps the layer alive, while navigating to a different project creates a fresh one.",
        file: "src/app.ts",
        code: `import { Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"
import { Filters } from "./controls"
import { FilterSwitch, Projects } from "./views"
import "./filters.css"

const shell = Route.define({ id: "shell", provides: Filters.layer })
const list = Route.define({ id: "list" })
const tree = Route.tree([{ path: "/", layout: shell, index: list }])
class Site extends Router.Service<Site>()("projects/Site", tree) {}

const layout = Page.template(shell, (_, ui) =>
  ui.el("section", {},
    ui.el("h1", {}, "Projects"),
    FilterSwitch(ui, {}),
    ui.el("div", { "data-router-outlet": "" }),
  )
)
const projects = Page.template(list, (_, ui) => Projects(ui, {}))

export const app = WebRouter.define({
  router: Site,
  pages: {
    shell: { views: { ready: layout } },
    list: { views: { ready: projects } },
  },
})`,
      },
      {
        id: "style-and-test",
        title: "Style the checked state",
        body: 'Import `@adeptus/ui/layer.css` at the top of your stylesheet, then drive your styles directly off `aria-checked="true"` so the visual thumb can never drift out of sync with the accessible state. Run `npm run dev`, press **Tab** to focus *Show archived*, and press **Space**. The thumb slides over, `aria-checked` flips to `true`, and Beacon appears.',
        file: "src/filters.css",
        code: `@import "@adeptus/ui/layer.css";

.filter {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.6rem 1rem;
}
.filter > span {
  width: 2rem;
  height: 1.2rem;
  border: 1px solid;
  border-radius: 1rem;
}
.filter > span::before {
  content: "";
  display: block;
  margin: 0.1rem;
  width: 1rem;
  height: 1rem;
  background: currentColor;
  border-radius: 50%;
}
.filter[aria-checked="true"] > span::before {
  transform: translateX(0.8rem);
}`,
      },
      {
        id: "local-control",
        title: "Keep a control in one component",
        body: "Every control also has `local`, for a control that only one component reads. Allocate it in the component's `state`, pass the current value and its change callback to `render`, and return the state update from the callback: the control runs the Effect a callback returns. A local control redraws when its component's state changes, so control every value it changes. A control that several components read belongs in a layer, made with `make`, and each component that draws it follows its `tick`, like `follows: ({ filters }) => ({ toggle: filters.toggle.tick })`; a control that changes where nothing follows its tick says so in the browser's log.",
        file: "src/invite.ts",
        code: `import { Dialog } from "@adeptus/ui/dialog"
import { Page } from "@adeptus/core/web"

export const Invite = Page.component({
  state: () => ({ open: false, dialog: Dialog.local({ id: "invite", open: false }) }),
}, (_, __, ui) => {
  const { open, dialog } = ui.state.value
  return dialog.render({
    open,
    onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
  }, () => ui.el("section", {},
    Dialog.Trigger(ui, dialog, {}, "Invite"),
    Dialog.Content(ui, dialog, {},
      Dialog.Title(ui, dialog, {}, "Invite people"),
      Dialog.Close(ui, dialog, {}, "Done"))))
})`,
      },
      {
        id: "form-controls",
        subsection: true,
        title: "Submit a control with a form",
        body: 'A control that holds a value has a hidden native input part (`Input`, `FormInput` or `HiddenInput`) that carries its `name` and value into the form\'s `FormData`. Give the control a `name` and draw that part inside the form: a checked `Switch.make({ id: "newsletter", name: "newsletter" })` with `Switch.Input(ui, toggle)` in the form submits `newsletter=on`. The package README lists every control\'s parts and the element each one draws.\n\nFor `SegmentedControl`, `RadioGroup` and `Rating`, draw one `Input` per option with the same `slotProps.value` as its visible radio. The server checks the selection passed to `render`, so a native form submits that value even without JavaScript.',
      },
      {
        id: "toasts",
        subsection: true,
        title: "Show a toast",
        body: 'Draw a toast region once with `Toast.make` and its parts, then show toasts from any Effect: `Toast.success("Saved")`, `Toast.error(...)`, `Toast.dismiss(id)`. `Toast.track({ loading: "Saving", success: "Saved", error: "Not saved" })` follows an Effect from a loading toast to its outcome without changing its result.',
        file: "src/save.ts",
        code: `import { Effect } from "effect"
import { Toast } from "@adeptus/ui/toast"

export const save = (write: Effect.Effect<void, string>) =>
  write.pipe(Toast.track({ loading: "Saving", success: "Saved", error: "Not saved" }))`,
      },
      {
        id: "enforce-controls",
        subsection: true,
        title: "Enforce the controls with lint",
        body: "`@adeptus/ui/lint` holds two lint rules. `adeptus-dom/no-raw-control` refuses a native control the package covers and names the one to use. `adeptus-dom/no-imperative-dom` refuses building, querying, rewriting or wiring elements by hand. The `app`, `spa` and `cloudflare` starters turn both on, with the [framework's own rules](/docs/agents#lint): run `npm run lint`. In an existing app, add them to `vite.config.ts` and run `npx vp lint src`. To allow an exception, turn a rule off for the files that need it, as the last override does.",
        file: "vite.config.ts",
        code: `import { adeptus } from "@adeptus/core/vite"
import { defineConfig } from "vite-plus"

export default defineConfig({
  plugins: [adeptus()],
  lint: {
    jsPlugins: ["@adeptus/ui/lint"],
    overrides: [
      {
        files: ["src/**"],
        rules: { "adeptus-dom/no-raw-control": "error", "adeptus-dom/no-imperative-dom": "error" },
      },
      // A canvas has no element tree for a view to describe.
      { files: ["src/chart/**"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
    ],
  },
})`,
      },
      {
        id: "available-primitives",
        title: "Available primitives",
        body: "Import the controls below from `@adeptus/ui/<subpath>`. They ship without a visual theme. The [primitive helpers](/api/ui/primitive) support custom controls.\n\nFor a drawer opened by a URL like `?step=review`, derive `open` from `page.search` and pass it to `sheet.render({ open, onOpenChange }, draw)`. Update the URL in `onOpenChange`. You can omit `Drawer.Trigger` and put `Drawer.Title` and `Drawer.Close` inside `Drawer.Content`.",
        table: {
          headers: ["Category", "Subpaths"],
          rows: [
            [
              "**Inputs & Forms**",
              "`button`, `checkbox`, `color-picker`, `date-input`, `date-picker`, `field`, `file-input`, `input`, `label`, `number-input`, `otp-input`, `password-input`, `radio`, `rating`, `segmented-control`, `slider`, `switch`, `time-input`, `toggle`, `token-input`",
            ],
            ["**Selection & Search**", "`autocomplete`, `combobox`, `command`, `listbox`, `select`"],
            [
              "**Overlays & Menus**",
              "`alert-dialog`, `dialog`, `drawer`, `hover-card`, `menu`, `menubar`, `popover`, `toast`, `tooltip`, `trigger-menu`",
            ],
            [
              "**Navigation & Layout**",
              "`accordion`, `carousel`, `collapsible`, `navigation-menu`, `pagination`, `resizable`, `scroll-area`, `separator`, `tabs`, `toolbar`, `tree`",
            ],
            ["**Data & Media**", "`avatar`, `calendar`, `image-cropper`, `meter`, `progress`, `timeline`, `waterfall`"],
          ],
        },
        callout: {
          kind: "tip",
          body: 'Put `@import "@adeptus/ui/layer.css";` before your own CSS so base positioning and accessibility rules stay in a lower cascade layer and are effortless to override.',
        },
      },
    ],
  },
  {
    slug: "devtools",
    project: "trail-notes",
    title: "DevTools",
    summary:
      "Inspect live components, trace slow navigations, and connect external tools or AI agents to your running dev tab.",
    group: "Development",
    sections: [
      {
        id: "install-devtools",
        title: "Set up the inspector",
        body: "The `app`, `spa` and `cloudflare` starters already install DevTools and enable it. In another project, install `@adeptus/devtools` for development and its peer `@adeptus/ui` as a regular dependency, at the same version as `@adeptus/core`. Its other peers are `effect` and, for the Vite bridge, Vite 8. Skip the first command if your project already has `@adeptus/ui` in `dependencies`.",
        file: "Terminal",
        code: `npm install --save-exact @adeptus/ui@${version}
npm install -D --save-exact @adeptus/devtools@${version}`,
      },
      {
        id: "vite-bridge",
        subsection: true,
        title: "Add the Vite bridge",
        body: "In a custom project, set `devtools: true` and restart Vite. The starters that include DevTools already set this option. The plugin attaches the bridge and mounts the inspector in the generated development entry. If you maintain your own Vite plugin list with `routerPlugin()`, place `devtoolsBridge()` from `@adeptus/devtools/vite` before it.",
        callout: {
          kind: "warning",
          body: 'The browser inspector requires a secure context. On a LAN address over plain HTTP, the app mounts without DevTools. Show Info messages in the browser console to see the default Effect logger’s `WARN` message. Use HTTPS or localhost for the panel. Keep the HTTP bridge and MCP on loopback. To disable the generated integration and bridge for everyone, set `devtools: false` or wire your own switch, such as `devtools: process.env.ADEPTUS_DEVTOOLS !== "0"`, and restart Vite.',
        },
        file: "vite.config.ts",
        code: `import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({
  plugins: [adeptus({ devtools: true })],
})`,
      },
      {
        id: "client-layer",
        subsection: true,
        title: "Mount the panel in development",
        body: "Skip this step if you use the generated browser entry. For a custom entry, pass the same root selector you gave to `start` and forward `import.meta.hot` so the tab connects to the bridge. Wrapping the layer in `import.meta.env.DEV` keeps the panel out of production. To turn off DevTools in development too, omit `Devtools.layer` here and any separately registered `devtoolsBridge()` in your Vite config.",
        file: "src/entry.client.ts",
        code: `/// <reference types="vite/client" />
import { Devtools } from "@adeptus/devtools"
import { start } from "@adeptus/core/web"
import { app } from "./app"

const running = await start(app, {
  root: "#view",
  hydrate: true,
  devtools: import.meta.env.DEV
    ? Devtools.layer({ root: "#view", bridge: import.meta.hot })
    : undefined,
})

import.meta.hot?.dispose(() => running.dispose())`,
      },
      {
        id: "inspect",
        title: "Inspect a running app",
        body: "Start `npm run dev` and open the DevTools launcher on the page. Click **Pick** and select any element, then walk up or down its component ancestors with the arrow keys and press **Enter** to inspect one. The **Instances** tab lists every mounted route, template, and component.\n\nTry it on the voting board from [Components and state](/docs/components): pick a vote button and you'll see the `Vote` component's mount key right alongside its state badge. DevTools displays live values for `follows` subscriptions while keeping private `ui.state.value` state encapsulated.",
      },
      {
        id: "timeline",
        subsection: true,
        title: "Trace a slow navigation",
        body: "Open **Timeline**, click a link, select any event, and hit **Isolate chain** to filter down to the exact sequence of operations triggered by that click. You can compare when the URL committed against when the DOM actually updated, and spot streamed resources arriving later.\n\nIn the [journal](/api/core/journal-events), `LoadJoined` means a reader joined work in progress. Follow its parent operations to find the producer when both used the same journal. `CacheHit` means a retained answer was available. Even when a query runs, the browser's HTTP cache can still serve its request. **Hide** filters the current view; **Mute** excludes future matches from both the panel and exported traces.",
      },
      {
        id: "bridge-check",
        title: "Connect an external tool",
        body: "With your app open in a browser tab, hit the bridge's `tabs` endpoint to see every connected session. An empty array means the bridge is up but no tab has attached yet (double-check `import.meta.env.DEV` and `import.meta.hot`). A 404 or HTML page usually means `devtoolsBridge()` isn't registered or you hit the wrong port.",
        file: "Terminal",
        code: `curl http://localhost:5173/__adeptus/devtools/tabs`,
      },
      {
        id: "panel-options",
        title: "Configure the panel",
        body: "With the generated client, `adeptus({ devtools: true })` mounts the panel with its defaults. A custom entry passes these options to `Devtools.layer` from `@adeptus/devtools`.",
        table: {
          headers: ["Option", "What it does"],
          rows: [
            ["`root`", "The selector of the element the app draws in, as given to `start`."],
            ["`bridge`", "`import.meta.hot`: connects the tab to the Vite bridge, so the pop-out and MCP can see it."],
            [
              "`open`, `size`, `mode`",
              'Whether the drawer starts open, its height in pixels, and `"docked"` or `"popout"`.',
            ],
            [
              "`webMcp`",
              "Registers four read-only, redacted trace tools in browsers with WebMCP for the layer's lifetime. Off by default.",
            ],
            [
              "`actionTimings`",
              "Asks the local Vite server for per-phase timings of enhanced form submissions. The generated client sets it from `devtools: { actions: true }`.",
            ],
            ["`channel`", "The `BroadcastChannel` name the pop-out uses to reach this tab, or `false` for none."],
          ],
        },
      },
      {
        id: "features",
        subsection: true,
        title: "What the panel offers",
        list: [
          "**Timeline**: every journal event and span, filters (`field=value`, Hide, Mute, Isolate), and **Isolate chain** for one operation's causes and effects.",
          "**Instances** and **Pick**: mounted routes, Layer scopes, templates, components and streams, and the ancestors of any element you pick.",
          "**Advisor**: findings from the recording, such as a slow load, updates that changed nothing in the DOM, a rejected hydration, a loader failure or defect, and stale cache entries, each with its evidence and a link to the event.",
          "**X-ray**: an overlay that outlines what each navigation redrew, warmer where it redrew more.",
          "**Time travel**: an inert snapshot of any published state. It does not rerun effects, canvas or media.",
          "**Chaos Lab** and network profiles: delay, fail or hold matching loads, or slow every load (`fast-3g`, `slow-3g`, `offline`) to see pending and error screens.",
          "**Repro pack**: a `.repro.json` export of the recording to share. Values of fields and query parameters whose names look like credentials, tokens, keys, sessions, cookies or e-mail are replaced with `[REDACTED]`, and submitted form fields are never recorded.",
          "**Export Vitest**: `Replay.toVitest` turns the recording into a test that runs the same navigations in memory.",
        ],
        body: "Everything runs in the dev server and the tab. Production builds include none of it.",
      },
      {
        id: "automation",
        title: "MCP server, Chaos Lab, and Replay",
        body: 'The core router emits structured `Journal` events (`operationId` + `origin: "client" | "server"`) and exposes `Inspector` and `Replay` from `@adeptus/core`. The bridge serves them over MCP at `/__adeptus/mcp`, so coding agents can drive and inspect the running tab. [Connect your agent](/docs/agents) lists every tool and a verification loop.',
        table: {
          headers: ["Capability", "What you can do"],
          rows: [
            [
              "**MCP inspection** (`/__adeptus/mcp`)",
              "`list_tabs`, `get_snapshot`, `get_trace` (with spans & unattributed gaps), `get_chain` (causal parent/child events), `get_bottleneck` (critical path of the last navigation), `get_findings` (Advisor cards), `get_hydration_report`, `get_console` and `get_dom`.",
            ],
            [
              "**Chaos Lab** (`RouterChaos` / MCP)",
              "Inject live delays, failures, or holds on specific routes/queries (`set_chaos_rule`, `release_all_held`) to test `when-ready`, pending states, and race conditions without editing code.",
            ],
            [
              "**Session Replay** (`Replay.toVitest`, `export_vitest`)",
              "Generate a Vitest file from the retained journal to replay navigation against your app. Recordings omit form inputs.",
            ],
            [
              "**Headless SSR & test tracing**",
              "Provide `@adeptus/devtools/headless` with `adeptus({ devtools: { headless: { token } } })` and a server-only token to stream server or Vitest traces into the visual popout RunViewer.",
            ],
          ],
        },
        callout: {
          kind: "tip",
          body: "See `examples/weather/vite.config.ts` for the bridge receiver and `scripts/review/devtools.mjs` for a producer that records an SSR request end to end.",
        },
      },
      {
        id: "bridge-endpoints",
        subsection: true,
        title: "Bridge endpoints and the pop-out",
        body: "The bridge answers under `/__adeptus/devtools` on the Vite dev server. Endpoints for one tab take `?tab=<tabId>` when several tabs are connected. **Pop out** opens `/__adeptus/devtools/popout` in its own window; it reaches the tab through a `BroadcastChannel` of the same origin (the `channel` option) and through the bridge, and **Dock** returns the panel to the page.",
        table: {
          headers: ["Endpoint", "What it answers"],
          rows: [
            ["`GET /tabs`", "The connected tabs."],
            [
              "`GET /snapshot`, `GET /journal`",
              "A tab's latest snapshot, and a page of its journal (`cursor`, `limit`).",
            ],
            ["`DELETE /journal`", "Forgets a tab's retained events."],
            ["`GET /recording`, `GET /test`", "The recording as `Replay.Recording` JSON, or as a Vitest file."],
            ["`POST /command`", "Sends a command to a tab: navigate, invalidate, a chaos rule."],
            ["`GET /popout`", "The pop-out page. `?run=<id>` opens a headless run."],
            ["`GET /runs`, `POST /runs`", "Headless runs, when `headless` is configured with a token."],
          ],
        },
      },
      {
        id: "exposure",
        subsection: true,
        title: "Who can reach the bridge",
        body: "By default, the bridge and the MCP endpoint answer only requests that arrive over loopback, without proxy headers, naming a loopback host, and, from a browser, from a page of the same dev server. Other machines and other origins get `403`, even when Vite listens on the network with `--host`. `adeptus({ devtools: { remoteBridge: true } })` lifts that check: then anyone who reaches the dev server can read the app's state and drive its tabs. The check does not authenticate local processes, so keep test data in development and authorize every write on the server.",
      },
    ],
  },
]
