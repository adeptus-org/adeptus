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

The Adeptus skills in the workspace link to the package sources. Edit the files under `packages/*/skills/`. Run `npm run check:agents` to compile their examples and the ones in the READMEs, and to check that they draw controls with `@adeptus/ui`. After building the framework, `npm run qa:first-site` installs the core archive in a clean npm project, runs skill setup twice, and builds and browses the shipped example.

For a discovery evaluation, generate a fresh app with the packed starter outside the repository, install dependencies and open a new agent session there. Give it only this brief.

> Build a responsive product catalog with search, shareable product details, favorites and a shopping cart. Verify the main shopping journey.

Record the agent and version, which skills it opened without prompting, whether it used typed links and scoped state, and what it actually verified. Test a deep link, Back, cart persistence across sibling pages and a narrow viewport. Repeat in a fresh directory per agent. Passing the archive checks proves the skills are discoverable on disk. Record agent selection separately.

The Effect skills in `.agents/skills/` and `.claude/skills/` are the same files. `npx skills install` restores both from `skills-lock.json`: `.agents/skills/` is the shared location for coding agents and `.claude/skills/` is where Claude Code looks. Update them with `npx skills update`, not by hand.

`npm run check` starts by checking the formatting: run `npm run fmt` to apply it. The formatter (oxfmt, through `vp fmt`) skips the files that scripts write (see `fmt.ignorePatterns` in `vite.config.ts`), and the one commit that formatted the whole repository is listed in `.git-blame-ignore-revs`, so `git blame` looks past it once you run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Add a regression test for a fix. Include a type test for changes to the TypeScript contract. The core's tests in `packages/adeptus/test` are grouped by feature (`navigation/`, `routes/`, `data/`, `actions/`, `forms/`, `renderer/`, `hydration/`, `server/`, `app/`, `devtools/`, `vite/`, `boundaries/`, `models/`) with shared helpers in `support/`. Put a new test beside the ones on the same feature, name it after what it checks rather than the review that found it, and title it in English. Run the affected example and describe how to reproduce the behavior in the pull request. For changes to the generated project, run `npm run qa:starters` and `npm run qa:application`. For package exports, run `npm run qa:package`. These checks install npm archives in temporary projects outside the workspace.

## Before opening a pull request

A pull request runs one job, [`npm run check`](.github/workflows/pull-request.yml) without a browser. It skips the core's tests when nothing the core is made of changed ([`scripts/pull-request-tests.mjs`](scripts/pull-request-tests.mjs)). Every other suite runs after the merge, so the author, person or agent, runs the ones the change needs before opening it and lists them in the pull request. Install Playwright's browsers first, as above: the unit tests that drive one skip themselves without it.

| What changed                                                 | Run                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anything                                                     | `npm run check`                                                                                                                                                                                                                 |
| `packages/adeptus/src`                                       | `npm run test:memory`, `npm run e2e` and `npm run qa:orbit`                                                                                                                                                                     |
| The cache or the store in `packages/adeptus/src`             | also `npm run qa:cache`                                                                                                                                                                                                         |
| `packages/adeptus-ui`                                        | `npm run test:browser --workspace @adeptus-example/weather` and `npm run qa:orbit`                                                                                                                                              |
| `packages/adeptus-devtools`                                  | `npm run qa:devtools`                                                                                                                                                                                                           |
| Package exports, package builds or `packages/create-adeptus` | `npm run qa:package`, `npm run qa:first-site`, `npm run qa:starters` and `npm run qa:application`                                                                                                                               |
| `website`                                                    | `npm run build:docs` and `npm run qa:docs`                                                                                                                                                                                      |
| An app in `examples/`                                        | `npm run build` and the app's browser suite: `qa:public`, `qa:adopcion` and `qa:stream` (Market), `e2e` (Playground), `qa:orbit` (Orbit), `build:supply` and `qa:supply` (Supply), or `test:browser` in its workspace (Weather) |

For a wide change, run every suite in CI on the branch with `gh workflow run check.yml --ref <branch>`. It does not block the merge.

[Verification](.github/workflows/check.yml) runs every suite on pushes to `main` and on release tags, with read-only repository access. Browser jobs cover the documentation, Market, Playground, Orbit, Weather and Supply. The package job builds and tests the distribution archives. The Playground's navigation e2e runs in Chromium, Firefox and WebKit. The starters run on Linux, macOS and Windows, and the package tests on Linux and Windows; the Windows jobs report without blocking until they have run green once. The browser suites stay on Linux, for the reasons at the head of the workflow. None of those jobs deploys a Worker or publishes a package. When a suite fails on `main`, fix it or revert the change before merging more work: a release tag reruns them all and does not publish until they pass. Keep credentials, personal configurations and generated bundles out of pull requests.

The required macOS result check warns instead of blocking only when GitHub reports both a runner allocation failure and a macOS capacity shortage, with no runner assigned and no steps started. This means macOS was untested. A failed test, manual cancellation, timeout or missing evidence blocks verification. To retry a test failure, rerun the macOS starter job and its dependents.

The router's concurrency is also checked on models. [Models](.github/workflows/models.yml) translates the PlusCal sources in `specs/` with `everystate pcal`, checks the TLA+ models with a pinned TLC and the tear model tests in `tear/` on Bun, every Monday and on every push to `main` that changes `specs/`, `tear/` or the router, cache and store in `packages/adeptus/src/`. Run them locally with `npm run qa:specs` (with `everystate` on PATH for generation and checking, optionally setting `TLA2TOOLS=path/to/tla2tools.jar` to check with TLC) and `npm ci --prefix tear && npm run qa:tear` (Bun on PATH). [specs/README.md](specs/README.md) and [tear/README.md](tear/README.md) say what each model promises. When a change to the router breaks a model, change the model with it and say why in the pull request.

## Release process

1. Review the changes and move the Unreleased entries of `CHANGELOG.md` under the new version, following the versioning policy at its top. Update the version in the root and each package, align the internal dependencies and example manifests, and refresh the lockfile. Run `npm run pack:release`, then `npm run qa:release`. The audit checks the filenames, version, license, package exports, workspace peers and npm registry integrity. It performs a dry run for each new package.
2. Wait for the checks on `main` to pass. Push a stable release tag such as `v0.1.2` on that exact commit. **Pushing a matching tag starts publication automatically.** The tag must match the workspace version.
3. [Publish to npm](.github/workflows/publish.yml) reruns verification and publishes the verified archives with OIDC and provenance. To retry a partial release, rerun the failed jobs on the same tag. Matching versions are skipped and any integrity mismatch stops the release.
4. Install the release in a clean directory using `npm create adeptus@X.Y.Z demo -- --template app`. Run the type check, tests, build and production server, then verify a direct request to `/trails/Calima` and browser navigation.
5. Check the **Deploy adeptus.run** job. After npm publication it deploys the site tested on that tag and checks the live version, `llms.txt` and downloads. If deployment fails, [check the docs environment](website/README.md#release-deployment) and rerun just that job while the artifact is available (seven days). Leave the published tag in place.
6. `npm run qa:release` warns about `0.0.0-*` placeholder versions that are still installable. A maintainer logged in to npm deprecates each one with the printed `npm deprecate` command, for example `npm deprecate @adeptus/core@0.0.0-stage "Placeholder release. Install the latest version."`. The publishing workflow has no token for this.

The four [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/) use `adeptus-org/adeptus`, workflow `publish.yml`, environment `npm` and direct publishing permission. To test authentication without releasing, push a temporary tag named `v-oidc-check-<unique-id>` on a reviewed commit. Only the diagnostic job runs. It checks token exchange for all four packages using npm dry runs. Remove the diagnostic tag afterwards.

Report possible vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Do not open a public issue containing private data. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
