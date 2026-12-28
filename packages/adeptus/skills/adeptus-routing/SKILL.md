---
name: adeptus-routing
description: Use when working on deep links, route parameters, nested layouts, redirects, history, navigation pending states and failed or superseded navigations in Adeptus.
---

# Route a visitor through an Adeptus application

If the task adds UI state, read [section 4 of the core skill](../adeptus-core/SKILL.md#4-draw-and-interact) first.

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces. Start with the URLs a visitor should be able to bookmark.

1. Identify which part changes the page identity, which is a shareable filter and which is transient UI. Use path params, search and component state respectively. Decode URL fields with Schema.
2. Keep full paths on pages inside a layout. Place shared chrome and services at the nearest common layout and draw the active child with `ui.outlet()`.
3. Generate destinations with `page.href`, `page.hrefSelf` or `app.href`. For a page without path params, use `page.href(home)`. Omit the params argument entirely, even an empty object. Use the app helper for parent layout search fields. For a link from a page to another page of its own kind, write `const trailHref = (name: string): string => app.href(trail, { name })`: the explicit return type ends the circular inference. Prefer a real anchor for a visible destination. Preserve modified clicks and browser Back.
4. Choose when the URL should commit and where a failed load belongs. Follow RouterStatus for feedback. Read [navigation policy](../adeptus-core/references/navigation.md) before changing the defaults.
5. Exercise a direct visit, a sibling navigation, Back and a slower navigation overtaken by another. Check both the URL and rendered content. See [verification](../adeptus-verify/SKILL.md).
