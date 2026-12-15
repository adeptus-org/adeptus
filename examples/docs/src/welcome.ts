import type { Article } from "./article-model"
import trailSource from "./trail.ts?raw"

export const welcome: Article = {
  slug: "introduction",
  title: "Introduction",
  group: "Getting started",
  summary:
    "Adeptus is a screen-first TypeScript framework built on Effect and the browser's Navigation API. Declare a route once and get validated URLs, fiber-cancelled data loading, scoped layers, SSR streaming, and View Transitions without component-level boilerplate.",
  sections: [
    {
      id: "why-adeptus",
      title: "Why Adeptus is different",
      body: "Most frontend routers stop at matching a path and rendering a component. Everything that actually breaks in production gets pushed onto your components: cancelling stale fetches, preventing spinner flicker, keeping layouts mounted, restoring scroll containers, wiring server-only secrets, and rolling back concurrent form writes.\n\nAdeptus moves those problems into the router itself, backed by Effect's structured concurrency, `Scope`, `Layer`, and `Schema`:",
      list: [
        '**[Screen-first architecture](/docs/screen-first)**: A route never swaps to `Ready` until both its essential data and lazy view module have loaded. Failed clicks can stay on the origin page (`onLoadError: "origin"`) without losing user context.',
        "**[Two navigation drivers](/docs/navigation-drivers)**: Run on the browser's native **Navigation API** (with real precommit, Stop-button fiber interruption, and zero-JS SSR fallback) or run **completely in memory** (`layerMemory`) for SSR, millisecond Effect tests, and embedded hosts.",
        "**[Effect-native lifetimes](/docs/services)**: Route `provides` layers are reference-counted with `RcMap` and tied to Effect `Scope`s. Shared layouts never tear down on sibling clicks, and missing services are caught by TypeScript at compile time.",
        "**[Automatic query graph & RFC 9111 HTTP freshness](/docs/cache)**: Calling one query inside another tracks dependencies, propagates `no-store`, and clamps cache lifetimes automatically.",
        "**[Outlet-scoped View Transitions](/docs/transitions)**: Built-in `Motion` presets animate only the inner `[data-router-outlet]` while shared layouts stand still, with shared-element flight via `data-router-flight`.",
        "**[Built-in Journal, Replay & MCP DevTools](/docs/devtools)**: Record real sessions, export them straight to Vitest via `Replay.toVitest`, inject failures in Chaos Lab, or inspect live tabs from AI agents over `/__adeptus/mcp`.",
      ],
    },
    {
      id: "first-route",
      title: "Your first route",
      body: "Say you're building a trail guide. Someone opens `/trails/Calima?view=map` and sends that link to a friend. When the friend clicks it, they should land straight on the map of Calima, without bouncing through a home page or losing the selected tab.\n\nEverything needed to render that screen is already in the URL: the path names the trail, and the query string picks the view. In Adeptus, you describe both with Effect Schemas and attach the route to a path in your route tree.",
      file: "src/trail.ts",
      code: trailSource.trim(),
    },
    {
      id: "match-a-url",
      subsection: true,
      title: "Match a URL",
      body: 'Pass `/trails/Calima?view=map` into `tree.match` and you get back `{ name: "Calima" }` and `{ view: "map" }`, already validated. Because decoding happens up front, your loaders never have to guess whether a parameter is missing or malformed.',
      demo: "route",
      note: "Try `/trails/Calima?view=list` above: the path matches, but `list` isn't a valid view, so Adeptus returns `Invalid`. A path like `/places/Calima` matches nothing at all and returns `NotFound`.",
    },
    {
      id: "typed-links",
      subsection: true,
      title: "Build a typed link",
      body: "The same route works in reverse when you need a URL. Hand `tree.href` the route and its values, and Adeptus formats the string while TypeScript checks both the trail name and the view. If you rename `/trails/:name` later, every link built with `tree.href` updates with it.",
      file: "src/trail.ts · append",
      code: `const map = tree.href(trail, { name: "Calima" }, {
  search: { view: "map" },
})
// "/trails/Calima?view=map"`,
    },
    {
      id: "from-route-to-page",
      title: "From route to page",
      body: "Once a URL matches, a route loads its essential data with an Effect and hands the verified result to your template as `page.data`. If the user clicks another trail before the first request finishes, the router interrupts the abandoned Effect fiber tree automatically.\n\nNot everything on a page has to block the first paint, either. A title and map can appear right away while a slower weather report [streams in separately](/docs/server-rendering#stream-a-resource), with its own loading and error states.",
    },
    {
      id: "where-to-start",
      title: "Where to start",
      body: "Follow the [Quick start](/docs/quick-start) to run a two-page trail guide locally in a couple of minutes, or jump to [manual installation](/docs/quick-start#install-existing) for an existing TypeScript project.\n\nWant the full mental model first? Read [Screen-first architecture](/docs/screen-first) and [Navigation API & in-memory](/docs/navigation-drivers), or trace a [live request through this site](/docs/request-lifecycle) from initial HTML to client navigation.",
    },
  ],
}
