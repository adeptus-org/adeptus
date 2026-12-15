# Change files

A pull request that changes what a published package ships (anything under `packages/*/` except its `test/` folder) adds one file here. Its name is free, for example `.changes/router-preload.md`:

```md
---
bump: minor
section: Added
---

`router.preload(href)` warms a destination without committing: it runs the guards and reads the layouts' and page's data through the store.
```

- `bump` is `patch`, `minor` or `major`. Before 1.0, a change that breaks a public API is `minor`, and a fix, a documentation change or a new API is `patch` (see the versioning policy at the top of `CHANGELOG.md`).
- `section` is one of `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security` or `Known issues`.
- The text is the changelog entry, written for users of the packages, as in `CHANGELOG.md`. It becomes one list item. Start it with `- ` to give several.

A pull request whose changes users don't see (a refactor, a test, a comment) carries the `no-change-file` label instead.

On every push to `main`, the [release workflow](../.github/workflows/release.yml) applies the pending files on the `release/next` branch: the largest bump sets the version, each entry goes under its section in `CHANGELOG.md`, and the files are deleted. It opens or updates the **Release vX.Y.Z** pull request. Merging it tags the version, and the tag publishes it. Run `node scripts/changes.mjs version` to see the result locally, then discard it.
