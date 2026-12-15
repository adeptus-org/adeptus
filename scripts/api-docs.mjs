// The API reference and its gate live with the docs site that shows them, so a copy of
// the site built against packed archives writes its reference from those archives. This
// keeps the repository's commands: `node scripts/api-docs.mjs [--check | --write-baseline]`.
await import("../examples/docs/api-reference.mjs")
