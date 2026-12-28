---
name: adeptus-data
description: Use when working on Adeptus page loaders, cached queries, freshness, invalidation, refresh behavior, deduplication and streamed resources and live EventSource feeds.
---

# Decide where a read belongs

If the task adds UI state, read [section 4 of the core skill](../adeptus-core/SKILL.md#4-draw-and-interact) first.

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces. Trace each value to the page, service or server that owns it.

- Use a page loader for work that belongs to one destination. A loader can combine multiple reads and other Effects.
- Use `Query.define` for a reusable resource and `Route.query` to select its arguments. Include inputs that distinguish answers. Keep session-specific data within its intended scope.
- Separate the first answer from refresh. Decide whether stale content can remain visible. Choose freshness and retention independently. After a successful write, invalidate the affected reads.
- When a server-rendered answer has expired as the browser starts and may not be drawn stale (`whenStale: "wait"`, or `max-age` with no `stale-while-revalidate`), the server's page stays on screen, not yet interactive, while the query is read again. Bound a read that can hang with `Effect.timeout`, and make form actions safe to repeat.
- Use `resources` for secondary reads when the `loading` branch is sufficient without JavaScript. A late `ready` or `error` patch needs a script. Load data required for native forms and their feedback with `query` or an SSR `load`.
- For server reads, check what can be serialized to the browser and which requests require a server endpoint. Follow [queries and streaming](../adeptus-fullstack/references/queries-and-streaming.md).
- For repeated live updates from EventSource or WebSocket, use a scoped service and components that follow it. See [the HttpApiSchema.StreamSse example](../adeptus-fullstack/references/live-events.md).
- Verify cold, repeated and expired reads, a failed refresh and a mutation followed by Back. Measure producer calls and rendered values separately with [the verification skill](../adeptus-verify/SKILL.md).
