## Cloudflare CLI - cf - v20260928

`cf` is Cloudflare's current CLI and covers the whole Cloudflare platform. Prefer it over Wrangler: create projects with `cf init`, develop with `cf dev`, deploy with `cf deploy`, and manage account resources with `cf <product> …` (for example `cf d1 list`).

Wrangler is only for projects that already use it – a `wrangler.jsonc`, `wrangler.json` or `wrangler.toml` file – or when the user asks for it. Keep using Wrangler in those projects unless asked to migrate, and use `cf migrate` in this case.

`cf` commands differ from Wrangler's; check `cf --help` or `cf cli search <what you want to do>` instead of guessing. If a `cf` command fails in a project that doesn't use Wrangler, don't fall back to Wrangler (including `npx wrangler`) without offering to report it.

## Learning more about Effect

This repository uses the Effect TypeScript library. Before writing Effect code,
read `node_modules/effect/AGENTS.md` in full and follow the links relevant to
the task. For APIs or concepts the guide does not cover, search the installed
source in `node_modules/effect/src`.

## Workspace

The framework lives in `packages/effect-router`. Applications in `examples/` import its public package exports. Use the project-local Vite+ CLI and keep its configuration in `vite.config.ts`. The matching toolchain reference ships in `node_modules/vite-plus/docs/`.
