---
name: adeptus-core
description: Design or change Adeptus screens, routes, queries, navigation policy, scoped services, page components and transitions.
---

Read node_modules/@adeptus/core/AGENTS.md for examples matching the installed version. Inspect the existing Route.tree and WebRouter.define together.

## Choose the owner

- Put durable identity in params and shareable controls in a search Schema.Struct. Generate links with tree.href. Preserve unrelated search values when changing one control.
- Give each route a stable id or use its inferred path key in pages. Keep a persistent layout above siblings sharing services. Return a Layer from provides when construction depends on params. Check scope disposal when leaving that branch.
- Describe a reusable read with Query.define and select it with query: ({ params }) => Route.query(ById, params). Include all inputs that change the answer. Choose load for a standalone Effect. Move independent slow reads into resources.
- Define writes inside actions: ({ action }) => ({ ... }). Derive optimistic data immutably from data and input. Return affected Route.query entries from invalidates. Exercise rejection and rollback.

## Decide what stays visible

Read (yield* router.state).screen. With commit "when-ready" and onLoadError "origin", keep the previous Ready screen interactive during a transition and surface failure at the origin. Use "destination" for a destination error page. Use commit "immediate" for a Loading screen at the new URL. Cover first load, Failed, Invalid and NotFound separately. Supersede a slow navigation and assert that only the winner publishes.

## Render

Use Page.template(route, (page, ui) => ...) for route data, Page.component for keyed local state and subscriptions. Define Page.ref once outside rendering, pass its capture at the element and release listeners with the mount scope. Supply ClientNeeds at browser startup. Configure enter and exit beside views using Motion.fadeIn or Motion.slideOut from @adeptus/core/web. Verify focus and navigation with motion disabled.
