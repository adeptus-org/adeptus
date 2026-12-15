## What changes

<!-- The behavior before and after, and why. Link the issue it fixes. -->

## How it was checked

<!-- The regression test you added, and how to reproduce the behavior in an example or a generated project. -->

- [ ] `npm run check` passes.
- [ ] A fix comes with a regression test. A change to the TypeScript contract comes with a type test.
- [ ] Changes to a generated project pass `npm run qa:starters`. Changes to package exports pass `npm run qa:package`.
- [ ] A change to a published package has a change file in `.changes/` ([format](../.changes/README.md)), or the `no-change-file` label when users see no difference. Public API changes are also in the README or `AGENTS.md` that shows them.
- [ ] No credentials, personal configuration or generated bundles are included.
