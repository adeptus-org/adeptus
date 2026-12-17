---
name: adeptus-interactions
description: Use when working on interactive Adeptus components, local state, shared preferences, keyboard and pointer input, timers, browser widgets, or cleanup on navigation.
---

# Choose the lifetime of an interaction

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces. Determine what should survive a redraw, a sibling navigation and a reload.

- For a single control use `Page.component` with local state and event handlers. For a value that should survive a reload in a shared link, use typed URL fields.
- For state shared across pages, provide an Effect service at their common layout. Use `SubscriptionRef` with component `uses` and `follows`. See [shared state](../adeptus-core/references/shared-state.md).
- Use `Page.ref` for native APIs. Scope browser listeners to the supplied signal. Dispose timers and external resources on abort. Send actions through the service and navigate with the supplied tools.
- Exercise keyboard and pointer paths, navigate away during work and return. Check for stale callbacks and duplicate subscriptions. The [interactive page example](../adeptus-core/references/interactive-pages.md) demonstrates these lifetimes with a timer.
