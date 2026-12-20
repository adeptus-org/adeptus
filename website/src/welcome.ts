import type { Article } from "./article-model"
import trailSource from "./trail.ts?raw"

export const welcome: Article = {
  slug: "introduction",
  title: "Introduction",
  group: "Getting started",
  summary:
    "Adeptus is a TypeScript framework built on Effect. Define typed URLs, load data and choose when a navigation changes the screen. Render the first page on the server and hydrate it in the browser.",
  sections: [
    {
      id: "why-adeptus",
      title: "Why Adeptus is different",
      body: "Think about a reader who opens an article from a list. Should the list stay usable until the article arrives? What happens if the reader opens another article first, or the request fails?\n\nIn Adeptus, you make those decisions on the route. The router coordinates navigation, the cache tracks reads and the view receives the result.",
      list: [
        '**[Screen-first navigation](/docs/screen-first)** waits for essential data and the view module by default on a link click. With `onLoadError: "origin"`, a failed load can leave the reader on the current page.',
        "**[Navigation drivers](/docs/navigation-drivers)** connect the router to the browser’s Navigation API or to an in-memory history for server rendering and tests.",
        "**[Effect services](/docs/services)** let a layout provide a service to its children. Navigating between siblings can keep the same service alive.",
        "**[Query dependencies](/docs/cache)** let you invalidate a record and refresh the pages that read it. Queries can use HTTP freshness headers or an explicit lifetime.",
        "**[View Transitions](/docs/transitions)** let you animate an outlet while its parent layout stays in place.",
        "**[DevTools](/docs/devtools)** let you inspect a navigation, delay a loader in Chaos Lab or export a recording as a Vitest test. The development bridge exposes these tools to coding agents over MCP.",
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
      body: "The example above matches URLs. To render a screen, use `Page.define` as in the [Quick start](/docs/quick-start). A page can read its essential data with `load` or `query`. The ready view receives the result as `page.data`.\n\nIf the reader chooses another trail, the router stops waiting for the first navigation. A compatible read can still reuse [work in flight](/docs/navigation-drivers#browser-navigation-api). A slower weather report can [stream separately](/docs/server-rendering#stream-a-resource), with its own loading and error states.",
    },
    {
      id: "where-to-start",
      title: "Where to start",
      body: "Follow the [Quick start](/docs/quick-start) to run a two-page trail guide locally in a couple of minutes, or jump to [manual installation](/docs/quick-start#install-existing) for an existing TypeScript project.\n\nWant the full mental model first? Read [Screen-first architecture](/docs/screen-first) and [Navigation API & in-memory](/docs/navigation-drivers), or trace a [live request through this site](/docs/request-lifecycle) from initial HTML to client navigation.",
    },
  ],
}
