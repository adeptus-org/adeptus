# From an npm install to a working website

Use this path when a project has installed Adeptus directly. For an existing app, preserve its package manager, scripts, route conventions, rendering mode and assets. Read its manifest, Vite config, app entry and tests first. Merge missing pieces without replacing existing files. An app created with the starter already has these pieces.

## Turn the brief into a first working path

Identify what visitors came to do, the content and actions each screen needs and which URLs must open directly. Inspect any reference for behavior and check the project's own branding, components and assets before designing. If the request is for a single page, start with one page. Add shared layouts, services, queries and integrations only when the behavior needs them.

Pick a delivery mode from the requirements. The default server output serves HTML per request and hydrates it. Static output suits known public pages. Provide `pagePaths` for dynamic static paths and enable hydration for interactions. SPA output needs a host fallback for deep links. See the installed README for deployment choices.

## Minimal Vite 8 project

In an empty directory with npm, initialize an ESM project. Skip packages already installed at compatible versions. Check the installed core package's engines and peer dependencies.

```sh
npm init -y
npm pkg set type=module
npm install @adeptus/core effect@~4.2.0
npm install -D vite@^8 typescript@7.0.2 @types/node
npm pkg set scripts.dev=vite scripts.build="vite build" scripts.preview="vite preview" scripts.typecheck="adeptus sync && tsc --noEmit"
```

For interactive controls, install `@adeptus/ui` at the same exact version as `@adeptus/core` before linking skills. Use its controls by default and import `@adeptus/ui/layer.css` once in the app stylesheet. The link-only example below needs just core.

For agent discovery, run `npx adeptus init` once after installing core. This only links the installed skills in the current project. A starter runs this step automatically during npm prepare.

Use the generated entries. A pre-existing Vite `index.html` or custom entry can override them. Inspect those files and preserve any necessary metadata or integrations when migrating. Keep `src/.adeptus/` out of version control.

```ts
// vite.config.ts
import { defineConfig } from "vite"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({ plugins: [adeptus()] })
```

```json
{
  "compilerOptions": {
    "target": "ES2024",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["node", "vite/client"],
    "allowImportingTsExtensions": true
  },
  "include": ["src", "src/.adeptus/*.ts", "vite.config.ts"]
}
```

Save the JSON as `tsconfig.json`. This small example demonstrates one complete interaction. Replace the example content, URL design and presentation with the user's brief.

```ts
// src/app.ts
import { App, Page } from "@adeptus/core/web"

const hours = Page.define({
  path: "/visit",
  head: () => ({ title: "Visit the studio" }),
  view: (_, { el }) =>
    el(
      "article",
      {},
      el("h1", { tabindex: -1, "data-router-focus": "" }, "Visit the studio"),
      el("p", {}, "Saturday, 10 am to 4 pm"),
      el("a", { href: homeUrl() }, "Back to studio"),
    ),
})
const home = Page.define({
  path: "/",
  head: () => ({ title: "Open studio" }),
  view: (page, { el }) =>
    el(
      "article",
      {},
      el("h1", { tabindex: -1, "data-router-focus": "" }, "Open studio"),
      el("a", { href: page.href(hours) }, "Plan a visit"),
    ),
})
export const app = App.define({ pages: [home, hours] })
function homeUrl(): string {
  return app.href(home)
}
```

Add the site's CSS in `src/style.css` and public assets in `public/`. Implement the actual content, responsive layout and interaction states before delivery. Follow the fullstack skill for server operations. Never install optional controls or inspection packages solely because an example uses them.

## Verify the visitor's path

Run the project's typecheck and build, then start the preview. For the example, open the home page, follow Plan a visit, reload the destination, go Back and follow the return link. Check the actual heading and URL at each step. Check keyboard navigation, narrow screens and browser errors. Verify server-rendered content with JavaScript disabled. For projects with tests or DevTools, follow the verification skill. Report what ran and any assumptions or unverified external integrations.
