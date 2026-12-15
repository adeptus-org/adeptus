# Contributing to Adeptus

Use the Node version in `.node-version` and npm. The root is a private npm workspace. The public packages are `@adeptus/core`, `@adeptus/ui`, `@adeptus/devtools` and `create-adeptus`. Keep the package versions and internal peer dependencies aligned. The apps in `examples/` are private consumers of the public exports. Write their interfaces, guides and test descriptions in English.

## Local checks

```sh
npm ci
npm exec -- playwright install chromium firefox webkit
npm run build
npm run check
npm run test:memory
```

The Effect skills in `.agents/skills/` and `.claude/skills/` are the same files. `npx skills install` restores both from `skills-lock.json`: `.agents/skills/` is the shared location for coding agents and `.claude/skills/` is where Claude Code looks. Update them with `npx skills update`, not by hand.

`npm run check` starts by checking the formatting: run `npm run fmt` to apply it. The formatter (oxfmt, through `vp fmt`) skips the files that scripts write (see `fmt.ignorePatterns` in `vite.config.ts`), and the one commit that formatted the whole repository is listed in `.git-blame-ignore-revs`, so `git blame` looks past it once you run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Add a regression test for a fix. Include a type test for changes to the TypeScript contract. The core's tests in `packages/adeptus/test` are grouped by feature (`navigation/`, `routes/`, `data/`, `actions/`, `forms/`, `renderer/`, `hydration/`, `server/`, `app/`, `devtools/`, `vite/`, `boundaries/`, `models/`) with shared helpers in `support/`. Put a new test beside the ones on the same feature, name it after what it checks rather than the review that found it, and title it in English. Run the affected example and describe how to reproduce the behavior in the pull request. For changes to the generated project, run `npm run qa:starters` and `npm run qa:application`. For package exports, run `npm run qa:package`. These checks install npm archives in temporary projects outside the workspace.

Pull requests and pushes to `main` run [verification](.github/workflows/check.yml) with read-only repository access. Browser jobs cover the documentation, Market, Playground, Orbit, Weather and Supply. The package job builds and tests the distribution archives. The Playground's navigation e2e runs in Chromium, Firefox and WebKit. The starters run on Linux, macOS and Windows, and the package tests on Linux and Windows; the Windows jobs report without blocking until they have run green once. The browser suites stay on Linux, for the reasons at the head of the workflow. None of those jobs deploys a Worker or publishes a package. Keep credentials, personal configurations and generated bundles out of pull requests.

The router's concurrency is also checked on models. [Models](.github/workflows/models.yml) runs the TLA+ models in `specs/` with a pinned TLC and the tear model tests in `tear/` on Bun, every Monday and on every pull request that changes `specs/`, `tear/` or `packages/adeptus/src/core/router/`. Run them locally with `npm run qa:specs` (TLC through `TLA2TOOLS=path/to/tla2tools.jar` and Java 11 or newer, or `everystate` on PATH) and `npm ci --prefix tear && npm run qa:tear` (Bun on PATH). [specs/README.md](specs/README.md) and [tear/README.md](tear/README.md) say what each model promises. When a change to the router breaks a model, change the model with it and say why in the pull request.

## Release process

Each pull request that changes a published package adds a change file to `.changes/`, with its version bump, its changelog section and its entry ([format](.changes/README.md)). A pull request users see no difference from carries the `no-change-file` label. The [Change file](.github/workflows/changes.yml) check enforces it.

1. On every push to `main`, the [release workflow](.github/workflows/release.yml) applies the pending change files on the `release/next` branch: it moves the version of the root, the packages and the examples, aligns their internal dependencies, writes the entries under the new version in `CHANGELOG.md` and refreshes the lockfile. It opens or updates the **Release vX.Y.Z** pull request, which runs the same checks as any other. Review it, edit the changelog there if it needs it, and run `npm run pack:release` and `npm run qa:release` on its branch. The audit checks the filenames, version, license, package exports, workspace peers and npm registry integrity. It performs a dry run for each new package.
2. Merging the release pull request is the decision to release. The release workflow sees that the push changed the version and pushes the tag `vX.Y.Z` on that commit. **The tag starts publication automatically.** A maintainer can still push a stable release tag by hand; it must match the workspace version.
3. [Publish to npm](.github/workflows/publish.yml) reruns verification and publishes the verified archives with OIDC and provenance. To retry a partial release, rerun the failed jobs on the same tag. Matching versions are skipped and any integrity mismatch stops the release.
4. Install the release in a clean directory using `npm create adeptus@X.Y.Z demo -- --template app`. Run the type check, tests, build and production server, then verify a direct request to `/trails/Calima` and browser navigation.
5. `npm run qa:release` warns about `0.0.0-*` placeholder versions that are still installable. A maintainer logged in to npm deprecates each one with the printed `npm deprecate` command, for example `npm deprecate @adeptus/core@0.0.0-stage "Placeholder release. Install the latest version."`. The publishing workflow has no token for this.

The release workflow acts as a GitHub App, because what `GITHUB_TOKEN` pushes or opens starts no workflow: the release pull request would get no checks and the tag no publication. The App needs read and write access to contents and pull requests on this repository. Its client ID is the `RELEASE_APP_CLIENT_ID` variable and its private key the `RELEASE_APP_PRIVATE_KEY` secret of the `release` environment, whose deployments are limited to `main`.

The four [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/) use `adeptus-org/adeptus`, workflow `publish.yml`, environment `npm` and direct publishing permission. To test authentication without releasing, push a temporary tag named `v-oidc-check-<unique-id>` on a reviewed commit. Only the diagnostic job runs. It checks token exchange for all four packages using npm dry runs. Remove the diagnostic tag afterwards.

Report possible vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Do not open a public issue containing private data. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
