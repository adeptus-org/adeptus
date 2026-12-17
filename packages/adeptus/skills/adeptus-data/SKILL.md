---
name: adeptus-data
description: Use when working on Adeptus page loaders, cached queries, freshness, invalidation, refresh behavior, deduplication and streamed resources.
---

# Decide where a read belongs

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces. Trace each value to the page, service or server that owns it.

- Use a page loader for work that belongs to one destination. A loader can combine multiple reads and other Effects.
- Use `Query.define` for a reusable resource and `Route.query` to select its arguments. Include inputs that distinguish answers. Keep session-specific data within its intended scope.
- Separate the first answer from refresh. Decide whether stale content can remain visible. Choose freshness and retention independently. After a successful write, invalidate the affected reads.
- Keep secondary work in resources when it can arrive after the page. For server reads, check what can be serialized to the browser and which requests require a server endpoint. Follow [queries and streaming](../adeptus-fullstack/references/queries-and-streaming.md).
- Verify cold, repeated and expired reads, a failed refresh and a mutation followed by Back. Measure producer calls and rendered values separately with [the verification skill](../adeptus-verify/SKILL.md).
