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
2. Wait for the checks on `main` to pass. Tag that exact commit as `vX.Y.Z`. Tags can trigger downstream automation, so create them only for a reviewed release.
3. For a package's first release, a maintainer with npm publish rights can publish the verified archive using `npm publish ./dist/release/<archive>.tgz --access public --ignore-scripts` and complete npm authentication. Publish core before UI, then DevTools, then the generator. Compare the registry's `dist.integrity` to the local SHA-512 for each archive.
4. For ongoing releases, configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for each package with GitHub organization `adeptus-org`, repository `adeptus`, workflow `publish.yml`, environment `npm` and permission for direct publishing. Restrict the GitHub environment to release tags and designate reviewers.
5. Run [Publish to npm](.github/workflows/publish.yml) manually on the release tag. It repeats the checks, downloads the archives from that run, verifies the tag and publishes with OIDC and provenance. The publishing job alone can request an identity token. A retry skips packages whose registry integrity already matches and stops on a conflict.
6. Install the release in a clean directory using `npm create adeptus@X.Y.Z demo -- --template app`. Run the type check, build and production server, then verify a direct request to `/trails/Calima` and browser navigation.

Report possible vulnerabilities privately through the repository's security reporting channel. Do not open a public issue containing private data.
