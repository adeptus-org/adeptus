# Changelog

All notable changes to the Adeptus packages are recorded here. `@adeptus/core`, `@adeptus/ui`, `@adeptus/devtools` and `create-adeptus` are released together with the same version.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Versioning and stability

Adeptus is pre-1.0. Until 1.0:

- A minor release (`0.2.0`, `0.3.0`) can change or remove public APIs. Its entry lists each breaking change under **Changed** or **Removed** with the code to update.
- A patch release (`0.2.1`) only fixes bugs, improves documentation or adds APIs. The 0.1.x patches did not follow this rule yet: 0.1.2 and 0.1.3 changed some form and action APIs.
- Install the four packages with the same exact version. Each one requires its siblings at that version.
- Effect is a peer dependency pinned to the 4.2 line. A change of the supported Effect version is a minor release.
- Supported runtimes: Node.js `^22.18.0 || ^24.11.0 || >=26.0.0` (the Cloudflare starter follows the `cf` CLI: `^22.23.0 || ^24.22.0 || ^26.12.0`), current Chromium and WebKit, and Cloudflare Workers.
- `@adeptus/core/advanced`, `@adeptus/core/web/advanced` and the DevTools wire formats are for adapter authors and can change in any minor release.

## [Unreleased]

### Added

- Projects created with `create-adeptus` include an `AGENTS.md`, a `CLAUDE.md` that imports it, a Vitest navigation test (`npm test`) and `src/app.server.ts` in the `app` template.
- The `app` and `spa` starters install `@adeptus/devtools` and `@adeptus/ui` for development, enable `adeptus({ devtools: true })` and register the DevTools MCP endpoint in `.mcp.json`.
- The starter focuses the page heading after each navigation (`data-router-focus`) and styles links whose navigation is pending or failed (`data-navigation`).
- `@adeptus/core` and `@adeptus/ui` ship Agent Skills in `skills/`. `npx skills sync` links them into a project, and `npx skills add adeptus-org/adeptus` installs them from GitHub.
- The core agent guide explains when to use `Page.define` or `Route.define`, `commit` and `onLoadError`, and how to keep an optimistic action on the server.
- `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue and pull request templates, and Dependabot updates for npm and GitHub Actions.

### Changed

- The starters accept Node.js 22.18 and later 22.x, 24.11 and later 24.x, and 26 or later, matching Vite+ and Vitest.
- `create-adeptus --core <archive>` expects the `@adeptus/ui` and `@adeptus/devtools` archives in the same folder.
- The generated README points to the guide in `node_modules/@adeptus/core` and prints `cd <folder>` in the next steps.

### Fixed

- A navigation that asks for HTML renders the page even when its last path segment contains a dot. A static file with that name still wins.
- The router's default error screen describes a loader's typed error generically instead of showing its message. Loader defects during browser navigation are logged in the browser console with their route.
- Server rendering logs the query and the schema issue when a loader's value cannot be encoded by its schema.
- Every `@adeptus/ui` slot draws with its element, including form inputs, and every control's `make` requires an `id`.

### Removed

- An unrelated workflow skill that was published in the repository's `skills/` folder.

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

[Unreleased]: https://github.com/adeptus-org/adeptus/compare/v0.1.3...HEAD
[0.1.3]: https://github.com/adeptus-org/adeptus/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/adeptus-org/adeptus/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/adeptus-org/adeptus/releases/tag/v0.1.1
