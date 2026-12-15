// A conditional is said as one (AGENTS.md, "Writing code here"): the lint rules that
// keep a match of Effect's data types, or a loop over an Option, from standing in for an `if`.
import { describe, it } from "vitest"
import { RuleTester } from "vite-plus/lint/plugins-dev"
import plugin from "../../../../scripts/lint/conditionals.mjs"

RuleTester.describe = describe
RuleTester.it = it

const rule = (name: string) => {
  const found = plugin.rules[name]
  if (found === undefined) throw new Error(`no rule ${name}`)
  return found
}

new RuleTester().run("no-match-as-if", rule("no-match-as-if"), {
  valid: [
    // Both branches give a value, and it is used.
    `const label = Bool.match(open, { onTrue: () => "open", onFalse: () => "closed" })`,
    `const shown = Option.match(found, { onNone: () => 0, onSome: (n) => n + 1 })`,
    `const run = () => Bool.match(ready, { onTrue: () => Effect.log("go"), onFalse: () => Effect.void })`,
    // The guard as a guard.
    `if (ready) start()`,
    // Match's own handlers of a tagged union are not these matches.
    `Match.valueTags(event, { Started: constVoid, Ended: (e) => end(e) })`,
  ],
  invalid: [
    { code: `Bool.match(ready, { onTrue: () => start(), onFalse: constVoid })`, errors: [{ messageId: "noOp" }] },
    {
      code: `const f = () => Bool.match(ready, { onTrue: constVoid, onFalse: () => stop() })`,
      errors: [{ messageId: "noOp" }],
    },
    { code: `Option.match(found, { onNone: () => {}, onSome: (n) => use(n) })`, errors: [{ messageId: "noOp" }] },
    { code: `pipe(found, Option.match({ onNone: Function.constVoid, onSome: use }))`, errors: [{ messageId: "noOp" }] },
    { code: `Arr.match(items, { onEmpty: constVoid, onNonEmpty: drawAll })`, errors: [{ messageId: "noOp" }] },
    {
      code: `Bool.match(count > 0, { onTrue: () => keep(), onFalse: () => drop() })`,
      errors: [{ messageId: "dropped" }],
    },
    {
      code: `Option.match(kept, { onNone: () => reset(), onSome: (left) => restore(left) })`,
      errors: [{ messageId: "dropped" }],
    },
  ],
})

new RuleTester().run("no-loop-over-option", rule("no-loop-over-option"), {
  valid: [
    `if (Option.isSome(found)) use(found.value)`,
    `for (const item of Option.toArray(found).concat(rest)) use(item)`,
    `const all = [...Option.toArray(found), ...rest]`,
  ],
  invalid: [
    { code: `for (const value of Option.toArray(found)) use(value)`, errors: [{ messageId: "loop" }] },
    { code: `for (const _ of Option.toArray(Option.filter(found, ok))) done()`, errors: [{ messageId: "loop" }] },
  ],
})
