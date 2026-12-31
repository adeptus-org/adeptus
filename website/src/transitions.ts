import type { Article } from "./article-model"

export const transitions: Article = {
  slug: "transitions",
  title: "Motion and View Transitions",
  summary:
    "Animate screen changes with the browser's View Transitions API, keeping shared layouts completely still while only the inner outlet moves, and flying shared elements across routes.",
  group: "Routing",
  sections: [
    {
      id: "page-motion",
      title: "Declare enter and exit motion on a page",
      body: "In Adeptus, transitions aren't bolted on with wrapper components that keep stale DOM trees alive in memory. Instead, each page in `WebRouter.define` can declare `enter` and `exit` motions using `Motion` from `@adeptus/core/web`.\n\nWhen navigating from page A to page B, Adeptus combines A's `exit` with B's `enter`, lazily injects the generated `@keyframes` CSS once into `<style data-adeptus-motion>`, and calls `document.startViewTransition({ types, update })`. If the browser doesn't support View Transitions, the tab is hidden, or the user has `prefers-reduced-motion: reduce`, Adeptus skips the animation cleanly and updates immediately.",
      file: "src/app.ts · page motion",
      code: `import { Motion, Page, WebRouter } from "@adeptus/core/web"

export const app = WebRouter.define({
  router: Projects,
  pages: {
    shell: { views: { ready: layout } },
    project: {
      views: { ready: detail },
      enter: Motion.fadeIn({ duration: 200 }),
      exit: Motion.fadeOut({ duration: 160 }),
    },
    edit: {
      views: { ready: editor },
      enter: Motion.slideIn({ from: "end", distance: "2rem", duration: 240 }),
      exit: Motion.slideOut({ to: "end", distance: "2rem", duration: 180 }),
    },
  },
})`,
    },
    {
      id: "motion-presets",
      subsection: true,
      title: "Built-in motion presets",
      body: 'Use the built-in presets for common transitions, or pass `Motion.named("my-type")` (or a plain string) to target `:active-view-transition-type(my-type)` in your own stylesheet.',
      table: {
        headers: ["Preset", "Animation & options"],
        rows: [
          [
            "`Motion.fadeIn(timing?)`",
            "Fades the incoming screen in (`duration` default `240`ms, `easing` default `cubic-bezier(0.2, 0, 0, 1)`).",
          ],
          ["`Motion.fadeOut(timing?)`", "Fades the outgoing screen out."],
          [
            "`Motion.slideIn({ from?, distance?, duration?, easing? })`",
            'Slides and fades in from `"start"`, `"end"` (default), or `"bottom"` (default distance `"2.5rem"`).',
          ],
          [
            "`Motion.slideOut({ to?, distance?, duration?, easing? })`",
            'Slides and fades out toward `"start"`, `"end"` (default), or `"bottom"`.',
          ],
          [
            "`Motion.named(name)`",
            "Passes a custom View Transition type name with no generated CSS so you can write your own keyframes.",
          ],
        ],
      },
    },
    {
      id: "outlet-scoped-transitions",
      title: "Keep shared layouts still automatically",
      body: 'Full-page View Transitions often look jarring inside an app shell because the sidebar and top navigation cross-fade even though they never changed.\n\nAdeptus solves this automatically. Whenever two screens share the same outermost layout, the outlet assigns `view-transition-name: router-outlet` to the kept layout\'s `[data-router-outlet]` and marks `html[data-router-scope="outlet"]`. Every built-in `Motion` preset targets `::view-transition-*(router-outlet)` in that mode, so **only the inner page animates while the surrounding shell stands completely still**. When navigating to a screen with a different layout (or no layout), the transition smoothly scopes back to `root`.',
      callout: {
        kind: "tip",
        body: "Same-screen updates, like toggling a query tab (`?tab=notes`), reuse the existing `screenId` and skip View Transitions altogether, keeping rapid filter changes crisp and instant.",
      },
    },
    {
      id: "shared-element-flight",
      title: "Fly shared elements between screens",
      body: 'Want a card thumbnail or project title to glide seamlessly from a list into its detail header? Mark the element inside the clicked link with `data-router-flight="hero-atlas"`, and give the destination element on the detail page `style="view-transition-name: hero-atlas"`.\n\nRight before capturing the old View Transition snapshot, Adeptus temporarily assigns `view-transition-name` on the clicked source element and clears it inside the DOM update callback, so the browser morphs it smoothly into the destination without leaving duplicate `view-transition-name` collisions in your list.',
      file: "src/views.ts · shared element",
      code: `// On the list card inside the link:
ui.el("a", { href: page.href(project, { id: item.id }) },
  ui.el("img", {
    src: item.cover,
    alt: item.title,
    "data-router-flight": \`cover-\${item.id}\`,
  }),
  item.title,
)

// On the detail page:
ui.el("img", {
  src: page.data.cover,
  alt: page.data.title,
  style: \`view-transition-name: cover-\${page.data.id}\`,
})`,
    },
    {
      id: "view-services",
      title: "Read navigation state inside any component",
      body: "Every Adeptus view automatically has access to two built-in Effect services from `@adeptus/core/web`, without prop drilling or context providers.\n\n`status.link(href)` returns a reactive ref for that address. It lives as long as something follows it: while a component, a view listener or a head reads it, the router keeps it and reads it again whenever the pending navigation, the last failed one or the address on display changes; once the last follower is gone, the ref is let go. Follow the links a component actually draws, not every link of a long list, and prefer the `data-navigation` attribute in CSS when the link only needs a style.",
      table: {
        headers: ["Service", "What components can read or do"],
        rows: [
          [
            "`Navigator`",
            'Navigate from an event handler via `uses: { nav: Navigator }`: return `nav.go(href)`, `nav.go(href, { history: "replace" })`, `nav.back` or `nav.forward`.',
          ],
          [
            "`RouterStatus`",
            "Follow, via `follows`: `status.navigation` (the navigation under way and its phase), `status.failure` (`Idle`, or `Failed` with the `href` and `error` of the last navigation, when it failed where it started), `status.link(href)` (one link's `Idle`, `Loading` or `Failed`), `status.page` (the page on display), `status.refresh` (`Idle`, or `Failed` with the `key` and `error` of each query on screen that could not be loaded again), `status.action(page, intent)` (the latest submission of one form: `Idle`, `Pending`, `Succeeded`, `Invalid` with `issues`, `Refused` with the declared `error` or `Failed` with a `message`) and `status.form(contract)` (the same, by the form's `FormAction` contract, for a component the page itself draws).",
          ],
        ],
      },
    },
  ],
}
