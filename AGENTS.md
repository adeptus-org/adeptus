## Cloudflare CLI - cf - v20260928

`cf` is Cloudflare's current CLI and covers the whole Cloudflare platform. Prefer it over Wrangler: create projects with `cf init`, develop with `cf dev`, deploy with `cf deploy`, and manage account resources with `cf <product> …` (for example `cf d1 list`).

Wrangler is only for projects that already use it – a `wrangler.jsonc`, `wrangler.json` or `wrangler.toml` file – or when the user asks for it. Keep using Wrangler in those projects unless asked to migrate, and use `cf migrate` in this case.

`cf` commands differ from Wrangler's; check `cf --help` or `cf cli search <what you want to do>` instead of guessing. If a `cf` command fails in a project that doesn't use Wrangler, don't fall back to Wrangler (including `npx wrangler`) without offering to report it.

## Learning more about Effect

This repository uses the Effect TypeScript library. Before writing Effect code,
read `node_modules/effect/AGENTS.md` in full and follow the links relevant to
the task. For APIs or concepts the guide does not cover, search the installed
source in `node_modules/effect/src`.

## Building Adeptus applications

Before creating or changing an app, including a showcase under `examples/`, read
`packages/adeptus/AGENTS.md` and `.agents/skills/adeptus-core/SKILL.md`. Start
with the page API in that skill. Existing showcases may demonstrate the
lower-level API for their own requirements. Choose a state owner before
adding interactions. For browser integrations read the skill's
`references/interactive-pages.md`. Use `adeptus-verify` for tests and MCP,
`adeptus-fullstack` for server data and actions, and `adeptus-ui` for headless controls.
Edit the source skills under `packages/`. The workspace entries link to them.

## Workspace

The framework lives in `packages/adeptus`. Applications in `examples/` import its public package exports. Use the project-local Vite+ CLI and keep its configuration in `vite.config.ts`. The matching toolchain reference ships in `node_modules/vite-plus/docs/`.

## Packages and boundaries

- `packages/adeptus` (`@adeptus/core`): the router, data layer, renderer, server and Vite plugin. `src/core` is host-independent: no DOM or Node types there (`test/boundaries/host-boundaries.test.ts` enforces it). `src/renderer` never imports `src/dom` or `src/web`.
- `packages/adeptus-ui` (`@adeptus/ui`): headless controls over `@ui-sdk/core`. `createParts` must cover every slot of the primitive it adapts.
- `packages/adeptus-devtools` (`@adeptus/devtools`): the panel, the Vite bridge and the MCP server. It reads core through its journal and inspector, not its internals.
- `packages/create-adeptus`: the starter templates. Each package's `AGENTS.md` and `skills/` are what users' agents read: keep them accurate and compiled.
- `website` is the documentation site at adeptus.run. The apps in `examples/` are showcases of the framework.

Core, ui and devtools are consumed through their built `dist`: after changing one, run `npm run build:framework` before testing its consumers.

## Commands

- `npm run check`: formatting, lint, typecheck, agent guide examples and the whole test suite. Run it before finishing a change.
- `npx vp test run <path>`: tests of one package or file. `npm run test:memory` runs them over the memory cache.
- `npx vp test run --since-last-run`, after each edit: only the tests that loaded a file changed since they last ran, and the ones that failed. The first run is a full one. After editing a package that others consume, run `npm run build:framework` first. It does not replace the full suite before finishing.
- `scripts/shared-tests.ts` lists the test files that share a worker. A new file runs isolated; the list says when one can join it.
- `npm run typecheck`, `npm run lint`, `npm run check:agents` on their own; `npm run fmt` applies the formatting.
- `npm run qa:starters`, `npm run qa:package`, `npm run qa:docs`: generated projects, published archives and the docs site (see `CONTRIBUTING.md`).
- Before opening a pull request, run the suites that [CONTRIBUTING.md](CONTRIBUTING.md#before-opening-a-pull-request) lists for what you changed and name them in its description. On a pull request CI runs only `npm run check`, without a browser and without the core's tests when the core did not change; the rest runs on `main`.

## Writing code here

- One module does one thing; services expose intent-named operations, not their Refs or Maps.
- Parse untrusted data with `Schema`. Typed errors are `Schema.TaggedError` with a real `message`.
- `Effect.run*`, `Promise` and `try/catch` belong only at runtime edges (Node, Vite, Workers, DOM callbacks). Keep mutable state inside Effect (`Ref`, `SubscriptionRef`, `Deferred`, `PubSub`), not in module-level `let` or global counters.
- Follow [Effect branching](packages/adeptus/AGENTS.md#branch-with-effect) in code and examples. Prefer `Match` for tagged unions and multi-way choices over `if` chains or nested ternaries. Keep a plain `if` for a simple guard.
- Use the value a match returns. `scripts/lint/conditionals.mjs` rejects discarded calls such as `Option.match(...)`, `Bool.match` with a `constVoid` branch and loops over `Option.toArray` used as guards.
- Applications, showcases and the website draw every control with `@adeptus/ui` and describe all their DOM in the view. Never draw a raw `button`, `input`, `select`, `textarea`, `dialog` or `details`, and never create, query, patch or wire elements by hand (`querySelector`, `createElement`, `setAttribute`, `textContent =`, `classList`, `style`, `addEventListener` for UI events). `@adeptus/ui/lint` (`packages/adeptus-ui/src/lint.ts`) rejects both, here and in the starters; rebuild the package after changing it. `@adeptus/core/lint` (`packages/adeptus/src/lint/rules.ts`) enforces the practices of the core guide in the same places: a rule needs a guide that says it, and no type, build or router error that already names the cause. When `@adeptus/ui` lacks a control, add it to `packages/adeptus-ui`; do not hand-build it in the app.
- No `any`, `@ts-ignore` or lint disables. An `as` cast or `!` needs a comment saying why it holds.
- Every fix gets a regression test that fails without it; type changes get a `*.types.ts` test.
- Commit messages describe the behaviour change in the imperative, like the existing history.
