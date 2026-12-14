# Contributing to Adeptus

Use the Node version in `.node-version` and npm. The root is a private npm workspace. The public packages are `@adeptus/core`, `@adeptus/ui`, `@adeptus/devtools` and `create-adeptus`. Keep the package versions and internal peer dependencies aligned. The apps in `examples/` are private consumers of the public exports. Write their interfaces, guides and test descriptions in English.

## Local checks

```sh
npm ci
npm exec -- playwright install chromium webkit
npm run build
npm run check
npm run test:memory
```

Add a regression test for a fix. Include a type test for changes to the TypeScript contract. Run the affected example and describe how to reproduce the behavior in the pull request. For changes to the generated project, run `npm run qa:starters` and `npm run qa:application`. For package exports, run `npm run qa:package`. These checks install npm archives in temporary projects outside the workspace.

Pull requests and pushes to `main` run [verification](.github/workflows/check.yml) with read-only repository access. Browser jobs cover the documentation, Market, Playground, Orbit, Weather and Supply. The package job builds and tests the distribution archives. None of those jobs deploys a Worker or publishes a package. Keep credentials, personal configurations and generated bundles out of pull requests.

Run `npm run dev:docs` to browse the guides, `npm run dev` to explore Playground, or `npm run dev:public` to open Market. Each [example](examples) has its own npm workspace.

The [scripts](scripts) directory contains the package and browser tests that run in CI, their sample applications, and the release tooling. Branch checks validate the archives independently of the version currently on npm.

## Release process

1. Review the changes, update the version in the root and each package, align the internal dependencies and example manifests, and refresh the lockfile. Run `npm run pack:release`, then `npm run qa:release`. The audit checks the filenames, version, license, package exports, workspace peers and npm registry integrity. It performs a dry run for each new package.
2. Wait for the checks on `main` to pass. Push a stable release tag such as `v0.1.2` on that exact commit. **Pushing a matching tag starts publication automatically.** The tag must match the workspace version.
3. [Publish to npm](.github/workflows/publish.yml) reruns verification and publishes the verified archives with OIDC and provenance. To retry a partial release, rerun the failed jobs on the same tag. Matching versions are skipped and any integrity mismatch stops the release.
4. Install the release in a clean directory using `npm create adeptus@X.Y.Z demo -- --template app`. Run the type check, build and production server, then verify a direct request to `/trails/Calima` and browser navigation.

The four [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/) use `adeptus-org/adeptus`, workflow `publish.yml`, environment `npm` and direct publishing permission. To test authentication without releasing, push a temporary tag named `v-oidc-check-<unique-id>` on a reviewed commit. Only the diagnostic job runs. It checks token exchange for all four packages using npm dry runs. Remove the diagnostic tag afterwards.

Report possible vulnerabilities privately through the repository's security reporting channel. Do not open a public issue containing private data.
