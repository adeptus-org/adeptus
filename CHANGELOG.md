# Changelog

All notable changes to the Adeptus packages are recorded here. `@adeptus/core`, `@adeptus/ui`, `@adeptus/devtools` and `create-adeptus` are released together with the same version.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Versioning and stability

Adeptus is pre-1.0. Until 1.0:

- A minor release (`0.2.0`, `0.3.0`) can change or remove public APIs. Its entry lists each breaking change under **Changed** or **Removed** with the code to update.
- A patch release (`0.2.1`) only fixes bugs, improves documentation or adds APIs. The 0.1.x patches did not follow this rule yet: 0.1.2 and 0.1.3 changed some form and action APIs.
- Install the four packages with the same exact version. Each one requires its siblings at that version.
- Effect is a peer dependency pinned to the 4.2 line. A change of the supported Effect version is a minor release.
- Supported runtimes: Node.js `^22.18.0 || ^24.11.0 || >=26.15.1` (the Cloudflare starter requires `^22.23.0 || ^24.22.0 || ^26.15.1`), current Chromium and WebKit, and Cloudflare Workers.
- `@adeptus/core/advanced`, `@adeptus/core/web/advanced` and the DevTools wire formats are for adapter authors and can change in any minor release.
- `@adeptus/core/internal` is the framework's own and is not public API: it can change in any release.

## [Unreleased]

## [0.11.0] - 2027-01-01

### Added

- `NavigateOptions` of `@adeptus/core/navigation` takes `source`, the element that started a navigation in memory: `navigateOptions("auto", info, { source: link })`. A history in memory hears no links, so an app that catches them itself had no way to say which one was pressed, and it never got `data-navigation`. The mark follows redirects. The browser's history leaves `source` out, because it knows the element already.

## [0.10.0] - 2026-12-31

### Changed

- A page on screen that can no longer be drawn shows its error view, with a `LoadDefect`, as when a navigation to it throws. It kept its old picture as if it were true, the router still said `Ready` and only the log had the error. This covers new data its view cannot draw, a resource's `ready` branch, and a component that throws when a ref it follows changes. The error view takes the place of the whole page, layouts included, until a retry or a navigation, and if it throws too the app's own error view is drawn: a page no longer comes back by itself at its next value. To lose only one part, catch the error inside its component and return a fallback.

### Fixed

- A component that throws while it is drawn again for a ref it follows no longer keeps the others that changed with it from being drawn.

## [0.9.0] - 2026-12-30

### Added

- `RouterStatus` has `failure`: `Idle`, or `Failed` with `href` and `error` after a navigation that failed where it started, until the next one has passed its guards. A component could not tell that a navigation from code had failed, because `navigation` goes back to `Idle` either way. New apps show a notice with it. A `RouterStatusShape` written by hand, such as a test's, needs the new field.
- DevTools warn when a page that waits for its data (`commit: "when-ready"`) is still loading after 200 ms, with the default `pendingAfter`, and nothing on screen shows it: in the browser console, in `get_console` of the MCP and in the terminal of `vp dev`, once per address. It finds a link whose `data-navigation` mark has no style, and a navigation from code without a progress line.
- New apps show that a tap worked. A pressed link or button dims at once and stays dim until its page opens, and a line at the top shows while any page loads, also after Back or a navigation from code. The line is the `Progress` component of `src/app.ts`, in a root layout. The agent guides have the same rules, for apps that replace the starter's stylesheet.
- `TriggerMenu.Input` takes `as: "textarea"`, for suggestions in text of several lines. It draws an `input` as before without it. The example in `TriggerMenu`'s documentation now opens: it keeps `open` and the query in the component's state.

### Changed

- `location.assign`, `location.replace`, `location.reload` and writing `location.href` load a document from the server, as they do without a router. The router took them before, so an app could not load a page from the server on purpose, as the security guide and the lint message advise after a sign-in. The same holds for `navigation.navigate(url)` and `navigation.reload()` called with no `info`, and for a `<meta http-equiv="refresh">`. To move within the app from code, use `nav.go(href)`, `tools.navigate(href)` or `router.navigate(href)`. Links, forms, `history.pushState`, Back and Forward are unchanged.

### Fixed

- A link to a page whose guard refuses it, with the failure kept at its origin, gets `data-navigation="failed"`, and the refusal is announced and logged, as for a load that fails. Before, only `status.link(href)` said so, and a link that had failed earlier kept its mark.
- A `Menu.RadioItem` is checked from its group's `value` the first time the menu opens, on the server too, and as soon as the value changes. Before, a `Menu.RadioGroup` with only a `name` never checked an item from its `value` or `defaultValue` and never ran its `onValueChange`; with an `id` as well, its items showed the value of the draw before. Other parts that show what the part around them is given had the same delay, such as an accordion trigger whose item becomes disabled.
- Two `Menu.RadioGroup`s in one menu may have items of the same value. Before, choosing an item of the first group changed the second. A radio item's generated element `id` now names its group twice, as in `view-item-sort-sort:date`.
- `Menu.ItemIndicator` shows the first time its menu opens, and moves as soon as the checked item changes.
- `render` may return an array of nodes, for every part. Before, a part that takes a prop from the part around it, such as a `Select.Item` or a nested `Tree.Item`, was drawn as an empty element there.
- A `local` popup that opens as a sheet is drawn as one: `Menu`, `Popover`, `Select` and the other controls with a `presentation` get `data-presentation="sheet"` and their `Viewport` as they open. With `"auto"`, or with `"sheet"` given only as it opened, they kept `"popover"` until the next draw.
- A page whose query is built from a `no-store` one no longer loads both again without end after a second navigation to it, such as a link that changes only the search. The screen now takes the answer of the load that read the new `no-store` one, as it already did for a query that is never fresh. That answer is still kept by no one: the screen takes it only while nothing has replaced it, a later change loads the page again, and so does the next visit. One case still loads again without end: two parts of a screen that read the same never-fresh or `no-store` query.
- A page with `commit: "immediate"` whose view throws once its data is in draws its `screens.error` with a `LoadDefect`, and the error is logged, as with the default `commit`. Before, it stayed on its loading view for good and nothing said why.
- A page no longer draws an outdated answer when another tab changes its data just after its load got that answer. The page's refresh now asks the storage, not only this tab, before it takes the answer of a load already running.
- A page's refresh no longer takes the answer of a read the app made itself, with `get` or `router.preload`, when that read is what made the page old. That read may have run with other services, such as another user's. The page now reads again for itself, which costs one more read. An answer that is still fresh is shared through the cache as before.
- The same holds for a query with the default `whenStale`, whose refresh took what the app's read left in the cache, stale already. And when the app's read fails, the page reads again for itself instead of showing that failure as its `refreshError`.
- A visit to the data a page already shows, such as a link that changes only the search, no longer keeps an outdated answer when the page's refresh read a newer one meanwhile. This happened with data nobody keeps: the page followed the newer answer, and the visit put the older one back until the next change.

## [0.8.7] - 2026-12-30

### Security

- New apps start with Vite+ 1.12.0. The 1.9.0 they had is affected by five published advisories, and `npm audit` reported it: files in a repository that is not yours could run code when you used `vp` in it. An existing app upgrades both packages together: `"vite-plus": "1.12.0"` and `"vite": "npm:@voidzero-dev/vite-plus-core@8.4.5000"`.

## [0.8.6] - 2026-12-30

### Fixed

- A streamed answer of an HTTP route, such as an SSE feed, ends when the request's signal aborts even if the host kept only the response body. Before, a garbage collection while it streamed could lose the abort, and the feed and its request services stayed open. `@adeptus/core/node` was not affected: it cancels the body when the client leaves.
- A page whose view, layout or error screen throws while the server draws it answers 500, logs an error and is sent `private, no-store`, whatever its `headers` say. Before, the empty page went with the screen's own status, 200 for a page that loaded, and with the app's cache headers. The document keeps its script and data, so the browser tries to draw the screen. A refused form still answers with its form page. A page that only draws in the browser because its view reads `window` or `document` answers 500 as well: move that code to a `Page.ref` or an event handler. A static build stops at such a page instead of publishing it blank.

### Changed

- Effect is 4.2.2 in the starters, the examples and the packages' own development. The packages still accept any `~4.2.0`. The `app` starter's client grows by 835 gzipped bytes with it.

## [0.8.5] - 2026-12-28

### Fixed

- A server-rendered page whose answer has expired as its script starts stays on screen, with its title and what was typed, while the query is read again. The view then starts from the new answer over the server's elements. This happens with `whenStale: "wait"`, on every load when it also has `staleTime: 0`, and with a `max-age` that passed with no `stale-while-revalidate`. Before, the router took the page away, showed the loading screen and drew the page again. A route's `loading` screen no longer replaces such a page.

## [0.8.4] - 2026-12-28

### Changed

- `adeptus-dom/no-imperative-dom` allows the listeners that `on` cannot replace when their options carry a `signal`: those on the window, the document or `visualViewport`, those with `capture: true`, and passive `wheel`, `touchstart` and `touchmove` ones. Without a `signal`, its message asks for it.

### Documentation

- The guides say how a page links to another page of its own kind, when a ref runs again, how to draw a running time, how to type a helper that takes children, when a component is drawn again with its parent, that two controls taking turns need a `key`, what hydration does with a drawing that differs, how a library's route handlers share the services of `appLayer`, which controls need JavaScript, how to split a large app into files, and how to run a form action from code.

### Fixed

- In development, an edit of an app whose views call `page.href` draws the new views in place. Before, the page always loaded again, with `RouteNotMounted` in the console, and lost what was typed and the scroll position. A form declared in the edited module goes on telling its status to the new views too.
- An Effect returned by a handler in the `attrs.on` of an `@adeptus/ui` part runs before the control's own handler, as a plain function does and as the guide of `@ui-sdk/core` says. `event.preventDefault()` in it keeps the event from the control, up to where the Effect first waits. Before, the Effect ran after the control had acted, so it could not prevent anything. An Effect that changes what the control shows now does so before the control acts on the event.
- A closed panel with `hiddenUntilFound`, such as that of a `Collapsible`, stays open when the browser found text in it before the page ran, as a link with `#:~:text=` can on a slow connection. Its control says that it is open. Before, the page folded the text away again as it started.
- A new tag of a page's `head` enters the document with all its attributes. Before, Chrome warned that a `rel="preload"` link had an invalid `href`, three times for each link.
- A layout and its page that read the same query share one read of the document also when the query answers at once and the server's cache keeps nothing, as `Cache.none`, the default, does. Before, such a query ran once for each level, the document shipped no answer, and the browser took the server's page away, loaded the data and drew the page again. Levels below the first that `provides` services of their own still read apart, since the query may answer otherwise with them.

## [0.8.3] - 2026-12-26

### Fixed

- An animation that changes an element's style on each frame no longer fills the DevTools panel's recording. The panel lists a repeated change of the same attribute on the same element once, until the router records its next event. The launcher shows `5000+` once older events have been dropped, and its tooltip says what it counts.
- Over an atomic store, such as the IndexedDB cache, a page follows what its query read again after the load the refresh took over failed or was interrupted. A later `invalidate`, `refresh` or new answer of one of those queries builds the page again, as it already did in memory. Before, the page kept its old data until it was opened again.

## [0.8.2] - 2026-12-26

### Fixed

- A component that follows a ref no longer describes every keyed row again on each change. Rows drawn by a keyed component without `state`, or given as the very same node, are left alone. Adding a row to a list of 800 took about 9 ms before and takes 1 to 2 ms now. The live events guide shows how to draw one.
- The `data-side` of a `Drawer.local` drawer now follows the `side` given to `render`. It showed the side before the last change, so a drawer that moved to the right still said `bottom`. The server's HTML and the first frame still show the side given to `local`, as the Drawer's documentation says.
- A `Switch.Root` with `type: "submit"` now sends its form once the page runs, as it did without JavaScript. The switch leaves the click and its keys to the browser and shows the `checked` given to `render`. The UI skill shows a switch that saves at once through a form action.
- A page whose query waits rather than draw stale data (`whenStale: "wait"`) and reads a query that is never fresh (`staleTime: 0` or `no-cache`) no longer loads both again without end after a second navigation to it. When a query's own load reads a new answer of something it is built from, which makes the query old, the screen now takes that load's answer instead of starting another. The cache already loads it again as it lands if what it read changed meanwhile, and a change from anywhere else loads the query again as before, also one that comes after that load read it and before the load ends in a failure, an interruption or not at all. `invalidate` still always loads again. Two cases still load again without end: a query built from a `no-store` one, and two parts of a screen that read the same never-fresh query.

## [0.8.1] - 2026-12-25

### Fixed

- Opening a page again now retries a load that hangs. A new navigation starts a load that has run for 10 seconds again, with the queries it reads, instead of waiting for it. It still joins a younger load, and one that a refresh or a `get` waits for too. The guides show how to limit how long a read may take.

## [0.8.0] - 2026-12-24

### Added

- `query.refresh(args)` and `query.refreshAll` read again for a live feed. The read under way reaches the screen and one more follows it, so events faster than a read no longer keep the old data on screen. `invalidate` and `invalidateAll` still reject answers from before a write.

### Fixed

- An app with the generated browser entry and a linked `@adeptus/core` no longer reloads its first page in development: Vite bundles `@adeptus/core/web/advanced` with the other modules the entry imports.
- `start()` now rejects with the original view error if the first draw fails during hydration. It cleans up the failed mount.
- Motions with different easings or slide distances no longer reuse the first animation's CSS. Default motion names stay the same.
- The `ServerRouter.handler` documentation now distinguishes an encoding failure on the first screen (HTTP 500) from an omitted late resource (the browser loads it).
- `Field` now applies validation, descriptions and disabled state to nested `Input` and `Textarea` controls in server HTML, before JavaScript runs.

### Removed

- Remove `remoteBridge` from your Vite `devtools` options. If it was the only option, use `devtools: true`. The DevTools bridge and MCP endpoint accept only local connections, as they did in 0.7.2.

## [0.7.2] - 2026-12-23

### Fixed

- `Navigator.urlAt` now returns `None` for history entries from another document, even on the same origin.
- A local `HoverCard` removes its content after Escape closes the preview, unless the content uses `keepMounted`.
- The live feed guide retries failed reads in the layout layer so the generated browser entry typechecks.

## [0.7.1] - 2026-12-22

### Added

- `RouterStatus.refresh` reports `Idle` or `Failed` with the `key` and `error` of each query that failed during a background refresh. The current data stays visible. Invalidate again to retry. The page or layout in `router.state` carries the same error as `refreshError`.
- `@adeptus/ui/lint` ships two lint rules for Vite+: `adeptus-dom/no-raw-control` refuses native controls that `@adeptus/ui` covers, and `adeptus-dom/no-imperative-dom` refuses building, querying or wiring the DOM by hand. To use them in an existing app, name the module in `lint.jsPlugins` and turn the rules on for `src/**`; the package README has the configuration.
- `@adeptus/core/lint` ships nine lint rules for the framework's practices, such as typed links, reads in loaders and no state in modules, and `recommended` to turn them all on. To use them in an existing app, name the module in `lint.jsPlugins` and give `recommended` to the override for `src/**`; the package README lists the rules.
- Every starter adds `npm run lint` with the rules of `@adeptus/core/lint`. The `app`, `spa` and `cloudflare` starters also turn on both rules of `@adeptus/ui/lint`.

### Fixed

- A `get` made right after `invalidate` or `invalidateAll` shares its request with the refresh of the screen. The router no longer interrupts that request and starts another. A request already running when its key was invalidated is still replaced.
- Local dialogs and drawers remove their content and backdrop after the closing animation unless kept mounted. Reopening no longer restores abandoned input from hidden elements. **Upgrading from 0.7.0:** closing can now interrupt actions on local controls inside the dialog. Save the next Effect when closing and run it from the dialog's `onOpenChangeComplete`. See [Close a command palette before navigating](packages/adeptus-ui/README.md#close-a-command-palette-before-navigating).
- A `Group` points to its `GroupLabel` in the server HTML and on the first draw, instead of staying unnamed until something redraws it. This covers `Autocomplete`, `Combobox`, `Command`, `Listbox`, `Menu` (also `RadioGroup`), `Select` and `TriggerMenu`.

## [0.7.0] - 2026-12-21

### Added

- Move the DevTools launcher to another corner by dragging it or using the arrow keys. DevTools remembers the position across reloads.
- Use `get_findings` to read Advisor results for a tab. Enable `devtools: { queries: true }` on a local Vite server to inspect query endpoint timings in `get_trace`.
- MCP chaos rules can target router actions by intent and EventSource connections by path. `get_snapshot` includes SSE rules and held connections.
- Exported Vitest sessions replay external invalidations from live feeds at their recorded times.
- The `state` of `Page.component` receives the props of the mount's first draw, without `key`. A row can give its controls their own IDs: `state: ({ id }: Row) => Button.local({ id: "remove-" + id })`.
- `head` in `Page.define` and `App.layout` also accepts `{ uses, follows, compute }`, so a page or layout can draw the title or `<html>` attributes from its services and update them in the browser.

### Fixed

- Field and Select labels point to their controls before hydration. Clicking a Select label focuses the trigger without opening the list.
- Advisor treats verified background loads as suggestions even across cached navigations.
- A `local` control drawn while the fieldset around it is disabled becomes available again when the fieldset is enabled.
- An `aria-label` on a part takes precedence over the control's own label part, such as `Select.Label`.
- Chaos Lab loader failures no longer open Vite's error overlay over the app's error screen. Real loader defects still open the overlay.

## [0.6.0] - 2026-12-20

### Added

- The guides show how to size and style the wrapper of `ui.stream` with its third argument and how to scroll a streamed region inside a height-constrained panel.
- The guides explain which forms and feedback keep working without JavaScript: keep them outside `ui.stream` and read their data in the page's `query` or `load`.
- The guides and skills show how to branch with Effect: `Match` for tagged unions and several conditions, `Option.match`, `Result.match`, `Boolean.match` and `Exit.match`.

### Changed

- **Breaking**. `Page.define`, `App.layout` and `Page.head` now pass a `Ready` or `Failed` state to `head`. Replace `head: ({ data }) => ({ title: data.title })` with `head: (page) => page._tag === "Ready" ? { title: page.data.title } : { title: "Page unavailable" }`. Return `{}` on failure to keep the default error title. Static callbacks work unchanged.
- The guides, starter and `createServerEntry` documentation say that `appLayer` is built once per server entry. In Vite dev, a reloaded entry can build its own while the old one finishes open responses.

### Fixed

- Failed destinations use the same title on the server, during hydration and on browser navigation, including Back. A failure that stays at the origin keeps its title.
- `SegmentedControl.Input`, `RadioGroup.Input` and `Rating.Input` submit the rendered selection before hydration and without JavaScript, even when the initial value differs. A form reset restores the control's own default.
- A `Drawer`, `Dialog` or `AlertDialog` rendered open without a mounted trigger, such as one controlled by the URL, draws its content on the server and in the browser and can be dismissed and opened again.
- `Page.define` infers an unannotated `head` alongside callback actions instead of requiring an actions record.

## [0.5.0] - 2026-12-19

### Added

- Export `routes` from `src/app.server.ts` as an Effect HttpRouter Layer to serve extra HTTP endpoints without replacing the generated server entry. Custom entries can pass `routes` to `createServerEntry`.
- The full-stack skill includes a working example of typed server-sent events, browser reconnection and cleanup when a page closes.

### Changed

- The `app`, `spa` and `cloudflare` starters install `@adeptus/ui` in `dependencies` so controls remain available in production. DevTools stays in `devDependencies`.
- `adeptus sync` warns when it cannot find a `ServerCheck` in a manual server entry.

### Removed

- **Breaking**. Replace `mount`, `mounts` and `Mounted` from `@adeptus/core/server/http` with native route Layers. Combine them with `Layer.mergeAll` and export `apiPrefixes` for paths outside `/api` and `/_data`. Leave the Web handler and its disposal to the entry.
- **Breaking**. Replace `eventRoute`, `EventRequest`, `ServerEvent` and `EventRouteOptions` with `HttpApiSchema.StreamSse` from `effect/http-api`. Use `events` for named events with IDs, read `request.headers["last-event-id"]` on reconnect and configure `keepAlive` and response headers explicitly.

### Fixed

- DevTools `get_dom` skips controls hidden by CSS, even when the selector points inside a `display: none` container.
- On insecure origins such as LAN addresses over plain HTTP, the app mounts and DevTools logs a warning instead of starting the browser inspector.
- Textarea submit shortcuts activate the default button so the POST includes its action intent. The router warns when a POST reaches a route with actions without an intent.
- `createServerEntry` infers services from an inline `Layer.effect` in `appLayer`. Type errors now suggest where to read route services, when to pass a capture to `Page.ref` and when to omit link arguments.
- `Button.Root` respects the handle's `type`, including `"submit"` and `"reset"`. The default stays `"button"`. An explicit `attrs.type` still wins.
- `Field.Error` follows the SDK's visibility and matching rules in server HTML and on redraw. Its return type now includes the empty fragment when no error is shown.
- Manual server entries can import `actions` from `./.adeptus/actions.server` even when the project has no action modules.

## [0.4.2] - 2026-12-18

### Added

- New projects link the installed Adeptus skills for coding agents during npm prepare. Existing projects can run `npx adeptus init`. Core now includes focused skills for routing, data and interactions.

### Changed

- On Node.js 26, use 26.15.1 or later for the [JSON.parse security fix](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability). The minimum versions for Node.js 22 and 24 are unchanged.

### Fixed

- Generated projects ignore skill links and their target files in Git, including directory junctions on Windows.

## [0.4.1] - 2026-12-17

### Fixed

- DevTools Vitest exports restore the initial history operation and reusable first-screen cache entries. They compare client decisions before the router closes, leaving server spans, hydration and rendering to browser diagnostics.
- MCP traces and causal chains encode unbounded cache lifetimes as JSON so the agent can inspect initial cache hits.
- Replay consumes recorded loader answers once and advances the test clock through the session. Missing initial fixtures produce an `IncompleteRecording` error. Record again from page load if an older export lacks those values.

### Added

- Apps can export a `replayLayer()` factory alongside `app` to supply typed test services. The Weather example demonstrates offline replay.

## [0.4.0] - 2026-12-17

### Added

- `Cache.atomic(Cache.indexedDB(name))` commits a value, its revision and its dependencies in one transaction across tabs. Use a dedicated database. `Cache.atomicMemory` supports shared tests and `Cache.AtomicStorage` supports custom transactional backends.
- `store.mutations.set` and `update` report acceptance. `store.mutations.expire` returns `Some(localMatches)` on acceptance and `None` on rejection. Atomic storage errors reach the Effect error channel. Text adapters provide best-effort coordination and acknowledge local changes only.

### Changed

- **Breaking for adapter authors.** Replace `adopt(key, data, { ifVersion, ...options })` and `store.revoke` with `const pending = yield* store.reserve(key, observations)` inside `Effect.scoped` before fetching. Call `pending.adopt(data, options)` or `pending.revoke()` once. Handle `Stored`, `Delivered` and `Rejected` on adoption. A custom cache session now implements `begin(key)` with scoped cleanup, and cache ports supply `reserve` and `mutations`.
- **Breaking for custom keys.** Rename any loader key beginning with `query-family:`. Use `query.invalidateAll` to invalidate a family. Persisted entries use a new format. The first read after upgrade starts cold and leaves older records untouched.
- Memory-only clients omit the storage listener and the code that restores persisted answers.

### Fixed

- Reservations retain dependency evidence through idle collection and recheck known inputs and tags at publication. One-shot delivery rejects superseded inputs.
- A family expiry reaches a pending first member and its projections. Changing an individual member invalidates observers of its family while preserving unrelated siblings. Publishing a circular dependency is rejected.
- Reservations track parameterized tag groups through publication. Revocation checks late inputs against family changes, and unrelated expirations preserve known input revisions.
- A replacement is rejected if publishing it would invalidate one of its own stored inputs.
- Cancelling an atomic expiry during dependency traversal leaves storage and subscribers untouched. Refreshing a member with unchanged dependencies avoids rewriting shared reverse edges.

## [0.3.0] - 2026-12-16

### Added

- `Journal.LoadJoined` reports a reader joining a compatible load in progress. Update exhaustive event handlers to handle it. `CacheHit` now means a retained answer.
- The API reference includes descriptions of journal fields. Documentation checks now compile standalone examples and verify namespace members in sites built from npm archives.

### Changed

- **Breaking:** In `Page.define`, `App.layout` and `Route.define`, replace `load: read, dataSchema: A, errorSchema: E` with `load: { run: read, success: A, error: E }`. Move `key`, `tags`, `staleTime` and `freshness` into `load` too. Use `load: read` for a client loader without options. For `ssr: true`, cover every typed failure except redirects with `load.error` or handle it inside `run`.
- `ssr: false` on a page or layout defers the matched branch to the browser, including queries. Queries render by default. Effect loaders require explicit `ssr: true` and `load.success`.
- Saving an action without `invalidates` revalidates the queries used to build the screen, including nested `.get()` calls. An explicit list targets only those entries and their dependents. `[]` skips additional invalidation. Optimistic changes always reconcile their own key.
- **Breaking for adapter authors:** `Loads.LoadSession` now requires `acquire` to join compatible work or register a producer before starting a read. Use the framework's load session to manage replacement. The optional `onJoin` callback observes joins separately from `onLoad`. A load's `execution` stays stable across replacement fibers.
- Independent writes no longer prepare unrelated query arguments. A loader result outside its declared schema is a contract defect in both SSR and client navigation.

### Removed

- **Breaking for adapter authors:** `Loads.BeforeRefresh` is no longer exported from `@adeptus/core/advanced`. Remove any explicit provision of this context reference. The store tracks which reads predate a write.

### Fixed

- Library builds preserve native ES module namespaces. Apps using just `Page.define` or `Query.client` can now drop unused methods when bundling.
- Router, server and DevTools timings use the Effect clock so simulated time works consistently in tests.
- `Cache.none` now tracks invalidations across retries, including parent keys such as `list` for `list#summary`. All cache backends return direct matches from `expire` and notify subscribers of affected dependents.
- A save prepares resource arguments once per mounted level, even when a newer save replaces the load in flight. An independent `Store.set` during the save can still reuse fresh resources.
- Concurrent reads share compatible work across routers. A failed query can be retried through a composed loader. With `Cache.none`, sequential reads fetch again even during a save.
- History restores persisted resources only when their keys match the current arguments, including on pages without a persisted loader value.

## [0.2.0] - 2026-12-15

### Added

- `@adeptus/core/testing` tests an app without a browser, Vite or a port. `Testing.router(app, { url, services })` is a scoped Effect that gives the app's router over a history in memory, with no store, an anonymous session and nothing drawing, once its first screen is decided. `Testing.server(app, { services, actions, queries })` answers documents, query endpoints and native form posts in process (`server.fetch(path)`, `server.submit(path, intent, fields)`), with `services` built once for the server and `requestLayer` for each request. Both follow Effect's `Clock`, so `TestClock` holds a slow loader, and run under `it.effect` of `@effect/vitest`. The starters' `src/app.test.ts` uses `Testing.router`, and every starter but `spa` ships a `src/server.test.ts` with `Testing.server`.
- `router.preload(href)` warms a destination without committing: it runs the guards, reads the layouts' and page's data through the store and prepares the views. Links marked `data-router-prefetch="intent"` (pointer resting on them or focus) or `"viewport"` (once on screen) preload their destination; the `prefetch` option of `start` and `WebRouter.layer` sets the default for every link (`"none"` unless set).
- `RouterStatus.navigation` is `Idle`, or `Pending` with the `href` and `phase` (`loading` or `committing`) of the navigation under way, for a page-wide progress indicator.
- The outlet announces each new screen's title, a navigation still pending after `pendingAfter`, and a navigation that failed at its origin in visually hidden live regions.
- `ResponseHeaders` from `@adeptus/core/server` appends headers and sets or expires cookies from actions, guards, query endpoints and the request's Layer.
- `signedCookieSession` keeps the session identity and its expiry in an HMAC-signed, `HttpOnly`, `SameSite=Lax` cookie, and provides `SessionIdentity` and `SignedSession` (`signIn`, `signOut`).
- `createServerEntry` takes `appLayer`, built once for the server and released by `dispose`, beside the per-request `requestLayer`. The generated entry reads `appLayer` and `services` from `src/app.server.ts`, and the framework's logs use the application's `Logger`.
- `queryRoute(endpoint, { authorize })` and `authorizeQuery` in `createServerEntry` check a query endpoint's request before its arguments are decoded. A typed failure answers 403.
- A failed action's status carries `issues` (each field the input schema refused, with its path and message) and `refusal` (the action's declared error). `Form.field` gives an input `aria-invalid` and `aria-describedby`, and the native 422 page shows the issues next to each listed field.
- `Page.define` accepts `view: Page.lazy(() => import(...))`, loaded beside the page's data in a chunk of its own.
- `Page.head` may return `jsonLd`, written as `<script type="application/ld+json">` elements, and may mix `name`, `property` and `http-equiv` meta tags.
- `Query.Service` takes `placeholder`, like `Query.define`. A query whose error includes `Query.TransportError` can be an endpoint with only its `path`.
- `Cache.memoryWith({ idleTime })` sets how long the memory cache keeps an entry nothing uses (five minutes with `Cache.memory`).
- `adeptus sync` writes `src/.adeptus/client.check.ts`: `tsc` reports a service the browser reads that neither `client.provide` nor the exported endpoints supply.
- `startSsr` takes `host`, the address it listens on (every interface unless set). On macOS a listener on every interface can share its port with another process listening on `127.0.0.1`, which then answers the connections to that address: give the address your clients dial.
- Documents wait at most `firstScreenTimeout` (30 seconds) for their first screen and answer 504 after it. The Node server's `close` waits at most `shutdownTimeout` (10 seconds) for open responses.
- `@adeptus/ui`: every control has `local` beside `make`; callbacks and actions may return an Effect, which the control runs; `Toast` shows toasts as Effects and `Toast.track` follows an Effect; a part can be drawn as another element of the same meaning with `as`.
- In development, loader defects shown in the browser are also printed in the terminal and Vite's error overlay, and server stack traces point at the source.
- The DevTools MCP endpoint runs on Effect's `McpServer` over Streamable HTTP with read-only, destructive and idempotent hints, and adds `get_recording`, `export_vitest`, `get_console`, `get_dom`, `wait_for_idle` and `clear_journal`. `navigate`, `back`, `forward` and `reload` wait for the navigation to end and return its outcome; `get_snapshot` asks the tab for a fresh snapshot with the pending and origin navigation.
- Projects created with `create-adeptus` include an `AGENTS.md`, a `CLAUDE.md` that imports it, a Vitest navigation test (`npm test`) and `src/app.server.ts` in the `app` template. The `app` and `spa` starters install `@adeptus/devtools` and `@adeptus/ui` for development, enable `adeptus({ devtools: true })` and register the MCP endpoint in `.mcp.json`. Their headings take the focus after a navigation.
- `@adeptus/core` and `@adeptus/ui` ship Agent Skills in `skills/`. `npx skills sync` links them into a project, and `npx skills add adeptus-org/adeptus` installs them from GitHub.
- The documentation site starts from `npm create adeptus`, adds guides for authentication and sessions, security, deployment targets, the Vite plugin and CLI, connecting a coding agent, performance, troubleshooting, a comparison with its methodology, versioning and extending the router, and a generated API reference for every entry point of the three packages, including a catalogue of journal events. `llms.txt` lists guides and API modules with absolute URLs.
- `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue and pull request templates, and Dependabot updates for npm and GitHub Actions.

### Changed

- The starters test with `it.effect` from `@effect/vitest`, which gives each test a `Scope` and Effect's `TestClock` and interrupts it when Vitest cancels it: `src/app.test.ts` and `src/server.test.ts` no longer pipe `Effect.scoped` and `Effect.runPromise`. A new project installs `@effect/vitest` 4.2.1 and `vitest` 5.1.2, the Vitest that Vite+ runs, so both register their tests with one copy. The guides, the `adeptus-verify` skill and the testing pages use it too.
- Effect is 4.2.1 in the starters, the examples and the packages' own development. The packages now require `~4.2.0` as a peer, matching the supported 4.2 line.
- A cache adapter implements `CacheStorage` from `@adeptus/core/cache`, a storage port of four members: `get`, `set` and `remove` of text by `DataKey`, all Effects that fail with `CacheStorageError`, and `changes`, a scoped Effect that starts listening when it runs and gives a `Stream` of the keys another writer changes from then on, so none is missed before the stream is read. Versions, locks, read contracts, expiry and retention are the framework's, layered over it, the same for every storage. Put the framework's cache on a storage with `Cache.over(storageLayer)`; `Cache.memoryStorage` and `Cache.keyValueStorage` (over any Effect `KeyValueStore`) are the bundled adapters, and `Cache.storage(kvLayer)` keeps working. `Cache.layer` now needs a `CacheStorage` instead of a `KeyValueStore`: write `Cache.over(Cache.keyValueStorage)`. `Cache.make` no longer needs `Persistence`.
- `Cache.localStorage` and `Cache.localStorageOf(window)` hear the `storage` events of the other tabs: memory lets go of a value another tab wrote since, and the next read finds what that tab kept.
- A server document costs less to draw: the router a request makes builds its pieces without a Layer each (no MemoMap entry, scope or finalizer apiece), the request's history and store and the views' static `RouterStatus` start no fibers, and the spans of every request and navigation capture no stack trace at each call.
- `router.navigate` and `nav.go` use `history: "auto"` by default: the current entry is replaced when the address is the one on display. An address that cannot be read fails with `InvalidHref` instead of `NavigationAborted`.
- Interrupting `router.navigate` (a timeout, an ended fiber) gives the navigation up while it is being decided, as Stop does. A committed navigation goes on.
- A load nobody waits for any more goes on for a grace period, which a returning reader joins, and is then interrupted, aborting its `signal`. An interrupted `Query.define` read with no other reader ends its fetch.
- A page that declares search fields keys its data by those fields alone, so tracking parameters and parameter order no longer make a new entry.
- A parameterized tag's `.all` expires every entry tagged with any of its arguments.
- With `commit: "immediate"`, the loading screen is drawn inside the layouts the destination shares with the current screen instead of replacing them.
- After a navigation, the focus moves to the element marked `data-router-focus`, or to the outlet when the page marks nothing, and stays where the reader put it when that element remains on screen.
- `subscribeRenderer` renderers return a `Result` instead of throwing their drawing failures.
- The generated server entry refuses to start when a form declared in a page's `actions` has no server binding, naming the page and intent. Every host refuses an app with a page under an endpoint prefix (`PageUnderEndpoint`).
- A form redirect to another origin is refused when it is bound; one chosen from the result after the write is dropped with a warning.
- `Replay.toVitest` imports `app` from `../src/app` and replays through `app.tree` by default.
- A `Router.Service` class gives app code the router's `Navigator` alone: `yield* AppRouter` has `state`, `changes`, `navigate`, `preload`, `back`, `forward`, `urlAt`, `reload`, `block`, `submit`, `act`, `store` and `tree`, and no longer `snapshot`, `subscribe`, `firstScreen` or the renderer's members. A renderer reads them from `yield* AppRouter.Drawing` and a host waits with `(yield* AppRouter.FirstScreen).firstScreen`; `AppRouter.layer` and `WebRouter.layer` provide all three (`Router.Faces<AppRouter>`). Replace `router.subscribe(listener)` in app code with `router.changes`, and `router.snapshot()` with `yield* router.state`. `start`'s `router` is the `Navigator` too; `running.firstScreen()` resolves once the first screen is drawn. `Router.make` still gives the whole router.
- The `Navigation` port of `@adeptus/core/navigation`, for a history adapter: `RouterInfo` is decoded once, where the history reads it, into a value whose fields are all there (`token` and `key` are `Option`s, `redirects` defaults to `0`, `afterAction` and `unblocked` to `false`); make one with `RouterInfo.make({ ... })` instead of an object literal, and carry `EncodedRouterInfo` where it leaves the process. A `NavigationRequest` always says `initial` and `source` (`null` when nothing started it), and a `NavigationHandler` always has `acts`. `isLed(info)` says whether a redirect or an action led the navigation.
- Every member of the `Navigation` port is an Effect: `currentUrl`, `currentEntryId`, `currentState` and `activation` are read with `yield*`, and `urlAt`, `setState`, `navigate`, `traverse`, `reload` and `blocks` return Effects. `navigate` takes all its options (`NavigateOptions`): `history`, `info`, `state` (an `Option`) and `onAbort` (an Effect, run when the history aborts the navigation before the router hears it); `navigateOptions(history, info)` fills in no state and nothing to run. A `NavigationHandler`'s `dropped` and `acts` return Effects. `router.urlAt(delta)` returns an Effect too; the views' `tools.urlAt` and `Navigator.urlAt` still read at once. `makeMemory` adds `url()` beside `state()` for a test that reads the entry at once.
- Every match the router mounts has a `MatchId` of its own (exported from `@adeptus/core`): a `Ready` screen and each of its layouts carry `matchId` in the router's state, another for each visit of an address, a layout kept by a navigation included. The router tells which match a part was drawn for by that id alone, so a copied or cloned part still finds its services. `Drawing.servicesOf(part)` and a renderer's `dataKey(part)` take a part with its `matchId` (the screen's own parts have it) instead of its `params`. What the router keeps for a match, its resources' owner and its level's services, is let go once no navigation, preload or action holds the match and the screen does not show it.
- The Node server serves `assets/` with a one-year immutable cache and other public files with an `ETag`.
- The starters accept Node.js 22.18 and later 22.x, 24.11 and later 24.x, and 26 or later, matching Vite+ and Vitest. `create-adeptus --core <archive>` expects the `@adeptus/ui` and `@adeptus/devtools` archives in the same folder.
- `Page.define` infers a page's data before typing its actions, so a page with path params, a loader and an optimistic action compiles, and a `dataSchema` of readonly arrays accepts a loader returning mutable ones. Type errors in routes and links name the mistake instead of an unrelated overload.
- `@adeptus/core` and `@adeptus/devtools` resolve every entry under the `default` condition beside `import`, export `./package.json`, and declare the Node.js versions the starters support in `engines` (`^22.18.0 || ^24.11.0 || >=26.0.0`).
- The entry points of `@adeptus/core` give each name once and leave the framework's internals out:
  - `fromHttpApi` and `withFetchOptions` moved from `@adeptus/core/http` to the `Query` namespace: `import { Query } from "@adeptus/core"`, then `Query.fromHttpApi(ctx, call)` and `Query.withFetchOptions(ctx, call)`. HTTP for a server stays in `@adeptus/core/server/http`.
  - The `Cache` port moved from `@adeptus/core/advanced` to `@adeptus/core/cache`, beside its layers: `import * as Cache from "@adeptus/core/cache"`, then `Cache.Cache`, `Cache.CacheShape`, `Cache.decodeWith`.
  - `Navigation` left `@adeptus/core/advanced`: `import * as Navigation from "@adeptus/core/navigation"`.
  - `dispatch` moved from `@adeptus/core/vite` to `@adeptus/core/node`, beside `requestOf` and `send`, which `@adeptus/core/vite` no longer re-exports.
  - `handler` and `routes` are only `ServerRouter.handler` and `ServerRouter.routes` in `@adeptus/core/server`. `publicConfigService` is `PublicConfig.Service` from `@adeptus/core/web`.
  - The server payload's wire format (`ServerPayload`, `LateEntry`, `ShippedEntry`, `InitialDatum`, `PAYLOAD_ID`, `serializePayload`, `serializeLate`, `DocumentParts`) and the render ids (`RenderIds`, `addressRenderIds`) left `@adeptus/core/server` for `@adeptus/core/internal`, which is not public API and is left out of the API reference. `ServerRouter.RenderIds` stays.
  - `Query.read`, `Query.checkedFailure`, `Query.QueryContractMismatch`, `Query.entryKey`, `Query.keyOf`, `Query.tagOf` and the load timing helpers (`Query.timingOf`, `Query.queryTiming`, `Query.timedLoad`, `Query.shorterLifetime`, `Query.boundByReads`, `Query.revalidating`, `Query.ownMillisOf`) are no longer exported. Name a query in `invalidates` to make all its entries old.
- A declared error says its own HTTP status, the same for a server-rendered document, a query endpoint and a form action: the `httpApiStatus` annotation of its schema (a query's `error`, a route's `errorSchema`, a form's `error`), the key Effect's `HttpApiSchema.status` and `HttpApiError` classes set. A declared error without it answers 422 everywhere: a document whose load failed with one answered 500 before. 500 is left for defects and failures the schema does not declare. A status outside 400 to 599 throws `InvalidDeclaration` (`invalid-error-status`) where the schema is declared. This replaces three options, removed:
  - `errorStatus` on `Route.define`, `Page.define` and `App.layout`: annotate the error instead, `class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { id: Schema.String }, { httpApiStatus: 404 }) {}` or `Schema.Literal("locked").annotate({ httpApiStatus: 423 })`.
  - `errorStatus` in the options of `ServerActions.bind`, `forPage` and `service`: annotate the form's `error`.
  - `queryStatus` in `createServerEntry`, `ServerRouter.routes` and `src/app.server.ts`, and `status` in `queryRoute`'s options: annotate the query's `error`.
  - A status that depends on a field of one class becomes a union with one member per status, refined with `Schema.makeFilter`: `Schema.Union([Failure.check(Schema.makeFilter((error) => error.status === 429)).annotate({ httpApiStatus: 429 }), Failure.annotate({ httpApiStatus: 502 })])`. The first member a value is gives its status. `options.status` still overrides any document's status.

### Fixed

- Links, navigation and SSR agree on static paths with spaces or Unicode characters, such as `/café`. A tree rejects two pages that declare the same address as `/café` and `/caf%C3%A9`.
- `ServerActions.service` can be declared at module scope in a Cloudflare Worker, before a request allows Web Crypto randomness.
- In Firefox, a page under the dev server no longer freezes when it leaves for another document that is slow to answer. Firefox closes Vite's socket as soon as the page starts leaving; DevTools then reported the error Vite logs for a message it could not send with another message, without end, and the page never reached the new document. The bridge sends nothing while Vite's socket is closed.
- On Windows, a project with no `index.html` of its own builds: `vp build` stopped at `[UNRESOLVED_ENTRY] Cannot resolve entry module index.html`. Vite names that entry with the platform's separators, and the `adeptus()` plugin looked for the page it generates under forward slashes alone.
- On Windows, the `adeptus()` plugin recognizes a project's files however Vite writes its root: with an 8.3 short name expanded (`RUNNER~1`) or either case of drive letter. A project under such a path kept serving an action module that had been moved, and skipped the generated entry's transform.
- A new project's `package.json` overrides `vite` and `vitest` with the versions it declares, so it installs one Vitest whichever package asks for it: the tests `@effect/vitest` declares are the ones `vp test` runs.
- A component or a view that follows `RouterStatus` is drawn in the same step as the screen: by the time `navigate` or `submit` resolves, the current page, a link's state and an action's status are drawn with the page, never a frame after it. They were drawn on the scheduler's next turn, so code reading the document after `navigate` saw the old status and the browser could paint one frame where the page was new and its navigation bar was not. A listener that throws is reported and does not stop the navigation.
- The cache hears a change another writer makes to its storage right after the cache is made. The session listened on a fiber of its own that had not run yet, so a change made before that fiber's first turn was missed and the cache kept serving its old copy. A storage's `changes` now starts listening when it runs.
- `send` from `@adeptus/core/node` settles when the reader leaves while a body streams: it cancels the body and resolves. It stayed pending for good, holding the response's stream, and on Node 24 left an unhandled `ERR_STREAM_PREMATURE_CLOSE` rejection that ends the process. It still rejects when the body itself fails.
- Opening the DevTools pop-out again while its window is open ends the pop-out that window showed before mounting the new one: the old one no longer keeps its keyboard shortcuts, its claim on the tab and its time-travel commands running unseen beside it.
- Starting the DevTools picker again while it is on gives the page its own cursor back when it ends: the new picker no longer saves the old one's crosshair as the page's cursor, and the old one no longer puts the page's cursor back while the new one runs. The x-ray overlay is replaced the same way.
- Two edits saved in quick succession during development draw the later one's views: an older hot page replacement whose lazy views took longer to import no longer installs them over the newer one's. `replace` resolves `superseded` for the older.
- A memory history (`Navigation.layerMemory`, `Navigation.makeMemory`) that a second router listens to before the first one's scope closes keeps the second listening: the first one's end no longer leaves the history deaf to every navigation.
- An action whose route guard redirects after the screen has moved on (a navigation, or a newer run of the same intent, since it was sent) still fails with `ActionRedirected`, but no longer navigates: the later navigation keeps its screen, as it already did for a redirect after a successful save.
- `keepDocuments` no longer keeps a document drawn from data a revalidation made old: a drawing of a path in flight when `revalidate` (or `KeptDocuments` in an action) forgets it answers its own request and is not kept, a drawing behind a stale document that ends after a newer one no longer replaces it, and a kept document's age counts from when its drawing started, not from when it ended.
- A load in flight while another tab or cache instance expires one of its key's names or tags over the same storage is loaded again, as one this cache's own expiry makes old: each load notes the storage's expiry token and the epochs it knows as it begins, an expiry moves that token before and after its epochs, and an answer whose epochs moved since is neither kept nor stored as current. What a load keeps is stamped with the epochs it was checked against as it landed.
- A cache no longer answers from memory with a value whose tag another tab or cache instance expired over the same storage: every expiry changes a token in the storage, and a read from memory checks the value's tags against the storage's expiries whenever that token moved since it last did, loading the value again once one was expired.
- A value the cache's storage kept is put back in memory only if no tag or name that makes it old was expired since it was stored, checked again under the key's lock and once more after memory took it: an expiry another tab or cache instance finished over the same storage while a read opened the record no longer lets that read, or any later one, answer with the old value.
- The cache's commit phase holds a fiber started inside an expiry only while that expiry lasts: one that writes after it ended waits behind the next expiry like any other, and one that came in while it lasted keeps the phase held until it is done. Background work a storage adapter started during one expiry no longer writes in the middle of the next.
- A view transition the browser skipped for a newer one no longer takes the newer one's movement scope (`data-router-scope`) off the document when it ends.
- Closing the tab within a second of pressing a link that another listener cancelled asks the blockers about leaving again: the cancelled click no longer counts as the page's own navigation, which skipped the confirmation and lost unsaved work. With several blockers, every one of them is told the same of one `beforeunload`.
- The router's steps (`Router.screen-prepare`, `Router.screen-publish` and the others) run in their spans without DevTools: the app's tracer no longer needs the journal on to see them. The journal only records events for DevTools and replay.
- A navigation the page started a little under a second after another is no longer forgotten at the earlier one's second: on WebKit, its `beforeunload` asked the browser's own prompt instead of the blockers.
- The `adeptus()` plugin recognizes a project's files when Vite resolves them through a symlink (macOS's temporary folders, a linked home): development action timings, the static client entry's location and the server-actions index refresh no longer miss them.
- A navigation that asks for HTML renders the page even when its last path segment contains a dot. A static file with that name still wins.
- Back and Forward between fragments of one page are left to the browser and keep the page mounted.
- In the emulated commit mode (browsers without a precommit handler), Escape stops a pending navigation.
- A first screen whose value its schema cannot encode answers 500 instead of shipping a document the browser cannot adopt. Server rendering logs the query and the schema issue.
- The router's default error screen describes a loader's typed error generically. Loader defects during browser navigation are logged with their route.
- On a loopback listener, `localhost`, `127.0.0.1` and `[::1]` on the same port count as one origin for form actions, and the Node server prints the URL it answers for.
- The memory cache releases the stored copy of entries it forgets, and link status refs are released once nothing follows them, keeping memory bounded in long sessions.
- Keyed lists move the fewest children when they change, and describing large templates is faster.
- Template listeners receive `currentTarget` typed as their element.
- Every `@adeptus/ui` slot draws with its element, every control's `make` requires an `id`, each subpath resolves under default conditions, and `layer.css` survives tree shaking.
- A head's structured data survives normalization of its tags.
- With the native commit mode, a navigation's handlers let go of its request, the element that started it and its decision once it is drawn, refused or aborted, and a cancelled navigation's error no longer keeps them through its stack. Chromium keeps some navigate events with their handlers (see Known issues), and with them kept everything the router had for the navigation.

### Security

- Form submissions larger than `maxFormBytes` (1 MiB by default) are answered with 413 before they are parsed.
- Template attributes the browser follows (`href`, `src`, `action` and similar) write addresses that would run script as `about:blank#blocked`.
- The DevTools bridge and MCP endpoint answer only loopback requests from the dev server's own pages, also when Vite listens on the network.
- DevTools repro packs withhold values of fields and query parameters whose names look like credentials, tokens, keys, sessions, cookies or e-mail addresses.

### Removed

- The wide cache port from `@adeptus/core/cache`: `CachePort`, `CacheShape`, `CacheReads`, `CacheWrites`, `CacheHydration`, `CacheEvents`, `CacheSession`, `CacheEntrySnapshot`, `Landed`, `Landing`, `Lookup`, `VersionedRead`, `contractOf`, `decodeWith` and `ownerOfRead`. `Cache.Cache` stays as the service the framework builds; implement `CacheStorage` instead of the `Cache` service.
- The `@adeptus/core/http` entry: its helpers are `Query.fromHttpApi` and `Query.withFetchOptions`.
- The unused `basePath` option of the DevTools bridge.
- The DevTools panel internals from `@adeptus/devtools`'s public entry (`Panel`, `DevtoolsStore`, `Timeline`, `Selection`, `Lab`, `Overhead`, `Commands`, `Controls`, `Channel`, `Bridge`, `Picker`, `Rows`, `Trace`, `Diagnostics`, `WebMcp`). The entry keeps `Devtools`, `Http`, `Transport`, `noopTransport`, `BridgeProtocol`, `ChannelProtocol`, `Popout` and `RunViewer`.
- An unrelated workflow skill that was published in the repository's `skills/` folder.

### Known issues

- Chromium (seen in 153) keeps the `NavigateEvent` of an intercepted navigation whose `precommitHandler` rejects, or that a later navigation interrupts, after it has ended, through later navigations and garbage collections, and with it its `sourceElement`: the link or submit button, even once it has left the page. When the precommit handler rejects it also keeps the handlers given to `intercept()`. The router rejects the precommit handler to cancel a navigation (a load that fails at its origin, a redirect made anew), and a navigation started while another is still deciding interrupts it, so in Chromium each of these leaves its event and source element in memory, released at the latest with the document. This is the browser's behaviour: the router's own objects for the navigation are let go of. Navigations that commit are not affected.

## [0.1.3] - 2026-12-14

### Changed

- Action observers require the route that declares the action: `status.action(page, intent)`. The action status and its matcher derive from the success codec (`ActionStatus(schema)`).
- Form reset is opt-in through `Form.resetOnSuccess()` from `@adeptus/core/web`. Edits made while a submission is pending, and cancelled submissions, are preserved.
- Search decoders compile when a route is mounted, and each codec decides how a missing value decodes.

### Fixed

- A successful save is published once, separately from its redirect and its refresh.
- The SSR error status and payload are resolved at the failing route.
- Native and enhanced form responses share the same destination validation.

## [0.1.2] - 2026-12-14

### Added

- `nativeRedirect` in `ServerActions.forPage` settings, for a destination that only applies to native form submissions.

### Fixed

- The `adeptus` CLI is linked on clean installs, and the release audit checks both CLI files.
- Enhanced cart updates in the Supply example stay on the product page.

## [0.1.1] - 2026-12-14

### Added

- First public packages: `@adeptus/core` (router, `Page.define` and `App.define`, layouts, typed links, queries, SSR, streaming, hydration, form actions and redirects, the template renderer and the `adeptus()` Vite plugin with static, SPA, Node, Fetch and Cloudflare outputs), `@adeptus/ui` (headless controls), `@adeptus/devtools` (inspector, Vite bridge and MCP tools) and `create-adeptus` (app, static, spa and cloudflare templates).

0.1.0 was published from the same integration a few hours earlier. Its differences from 0.1.1 were not recorded.

[Unreleased]: https://github.com/adeptus-org/adeptus/compare/v0.11.0...HEAD
[0.11.0]: https://github.com/adeptus-org/adeptus/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/adeptus-org/adeptus/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/adeptus-org/adeptus/compare/v0.8.7...v0.9.0
[0.8.7]: https://github.com/adeptus-org/adeptus/compare/v0.8.6...v0.8.7
[0.8.6]: https://github.com/adeptus-org/adeptus/compare/v0.8.5...v0.8.6
[0.8.5]: https://github.com/adeptus-org/adeptus/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/adeptus-org/adeptus/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/adeptus-org/adeptus/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/adeptus-org/adeptus/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/adeptus-org/adeptus/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/adeptus-org/adeptus/compare/v0.7.2...v0.8.0
[0.7.2]: https://github.com/adeptus-org/adeptus/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/adeptus-org/adeptus/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/adeptus-org/adeptus/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/adeptus-org/adeptus/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/adeptus-org/adeptus/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/adeptus-org/adeptus/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/adeptus-org/adeptus/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/adeptus-org/adeptus/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/adeptus-org/adeptus/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/adeptus-org/adeptus/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/adeptus-org/adeptus/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/adeptus-org/adeptus/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/adeptus-org/adeptus/releases/tag/v0.1.1
