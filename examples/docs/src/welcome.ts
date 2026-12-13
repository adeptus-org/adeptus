import type { Article } from "./article-model"
import trailSource from "./trail.ts?raw"

export const welcome: Article = {
  slug: "introduction",
  title: "Introduction",
  group: "Getting started",
  summary:
    "Adeptus is a TypeScript framework for building web applications with Effect. You define a route once and use it to build links, load data and render pages on the server and in the browser.",
  sections: [
    {
      id: "first-route",
      title: "Your first route",
      body: "Imagine you’re building a trail guide. A reader opens `/trails/Calima?view=map` and shares the link with a friend. Both should see a map of Calima, even if they’ve never visited the home page.\n\nThe path tells you which trail to load. The search parameter tells you how to display it. In Adeptus, you describe both with a schema and give the route a path in the route tree.",
      file: "src/trail.ts",
      code: trailSource.trim(),
    },
    {
      id: "match-a-url",
      subsection: true,
      title: "Match a URL",
      body: "With `/trails/Calima?view=map`, `tree.match` gives you `name` set to `Calima` and `view` set to `map`. It checks both values before the app loads any data.",
      demo: "route",
      note: "The URL `/trails/Calima?view=list` matches the trail route, but the schema rejects `list`. That gives you `Invalid`. The path `/places/Calima` matches no route, so you get `NotFound`.",
    },
    {
      id: "typed-links",
      subsection: true,
      title: "Build a typed link",
      body: "The same definition works in reverse. Give `tree.href` the route and its values. TypeScript checks the trail name and the view, and Adeptus builds the URL. Change the path in the tree and every link built this way follows it.",
      file: "src/trail.ts · append",
      code: `const map = tree.href(trail, { name: "Calima" }, {
  search: { view: "map" },
})
// "/trails/Calima?view=map"`,
    },
    {
      id: "from-route-to-page",
      title: "From route to page",
      body: "A route can load the trail description with an Effect. A page template receives the result as `page.data`. If a reader clicks another trail while the first one is loading, the router can interrupt the earlier work.\n\nThe page decides what readers need first. A title and a map might be enough to get started. A slower weather report can [arrive separately](/docs/server-rendering#stream-a-resource), with its own loading and error states.",
    },
    {
      id: "where-to-start",
      title: "Where to start",
      body: "Follow the [Quick start](/docs/quick-start) to run a two-page trail guide on your machine. If you already have a TypeScript project, [install the core package](/docs/quick-start#install-existing) in that project.\n\nNew to Effect? Learn to [read a loader’s type](/docs/concepts#effect). If you’re deciding where to fetch data, follow a [request through this site](/docs/request-lifecycle) from the first HTML response to the next click.",
    },
  ],
}
