---
name: adeptus-interactions
description: Use when working on interactive Adeptus components, local state, shared preferences, keyboard and pointer input, timers, EventSource, WebSocket, live streams, browser widgets, or cleanup on navigation.
---

# Choose the lifetime of an interaction

If the task adds UI state, read [section 4 of the core skill](../adeptus-core/SKILL.md#4-draw-and-interact) first.

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces. Determine what should survive a redraw, a sibling navigation and a reload.

- Start with the matching `@adeptus/ui` control. Read the UI package's `skills/adeptus-ui/SKILL.md`. Never draw a raw control the package covers. Use `ui.el` only for structure and native elements without a matching control.
- Hear clicks, keys, pointers and input with `on` in `ui.el` attrs or the control's callbacks, never with `addEventListener` on an element. Only what `on` cannot hear takes a listener, added in a `Page.ref` with its signal: `document.addEventListener("keydown", keys, { signal })` for the window, the document or `visualViewport`, `{ capture: true, signal }` to hear a press before the control does or a `toggle` that does not bubble, and `{ passive: true, signal }` for `wheel` and touch. Put what the handler changes in state and let the view draw it.
- For a single control use `Page.component` with local state and event handlers. For a value that should survive a reload in a shared link, use typed URL fields.
- For state shared across pages, provide an Effect service at their common layout. Use `SubscriptionRef` with component `uses` and `follows`. See [shared state](../adeptus-core/references/shared-state.md).
- If a browser API supplies data that views draw (EventSource, WebSocket, BroadcastChannel or polling), adapt it to an Effect Stream in a service. Keep status, tokens and tool calls in `SubscriptionRef` state. Set `provides` on the owning page or layout. Draw with `Page.component`, `uses` and `follows`. See [live server events](../adeptus-fullstack/references/live-events.md).
- For an object attached to one element (canvas, audio, map or terminal widget), use `Page.ref` or `Page.elementResource`. Scope listeners to the signal and release resources on abort.
- A ref must never build or patch DOM a view could draw. If a ref calls `createElement`, `append`, `setAttribute` or `classList`, or assigns `textContent`, `style` or `dataset`, keep that value in state and draw it with `ui.el` in the view instead. A ref may read its element, observe it and call `element.animate`. A third-party widget may manage its own subtree.
- Keep interpolation local when a value changes on every animation frame. Measure with DevTools `get_trace` and a browser performance trace before attributing a slowdown to redraws.
- Exercise keyboard and pointer paths, navigate away during work and return. Check for stale callbacks and duplicate subscriptions. The [interactive page example](../adeptus-core/references/interactive-pages.md) demonstrates these lifetimes with a timer.
