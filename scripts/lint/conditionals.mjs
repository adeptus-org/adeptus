// Lint rules for conditionals written as something else (AGENTS.md, "Writing code here"):
// a plain `if` for a guard or a side effect, `Match` for a tagged union, and a `match`
// of Effect's data types only where both branches give a value that is used.
import { definePlugin, defineRule } from "vite-plus/lint/plugins"

/** The modules of Effect whose `match` takes `{ onX: …, onY: … }` handlers. */
const matchers = new Set(["Bool", "Boolean", "Option", "Arr", "Array", "Result", "Exit"])

const isMatchCall = (node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  !node.callee.computed &&
  node.callee.property.type === "Identifier" &&
  node.callee.property.name === "match" &&
  node.callee.object.type === "Identifier" &&
  matchers.has(node.callee.object.name)

/** A handler that does nothing: `constVoid`, `Function.constVoid` or `() => {}`. */
const doesNothing = (node) =>
  (node.type === "Identifier" && node.name === "constVoid") ||
  (node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    node.property.name === "constVoid") ||
  ((node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") &&
    node.body.type === "BlockStatement" &&
    node.body.body.length === 0)

const handlersOf = (node) => {
  const options = node.arguments.find((argument) => argument.type === "ObjectExpression")
  return options ? options.properties.filter((property) => property.type === "Property") : []
}

const noMatchAsIf = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Disallow a match of Bool, Option, Array, Result or Exit used as an `if`." },
    messages: {
      noOp: "A branch of this match does nothing: it is an `if`. Write a plain `if` (or `Match` for a tagged union).",
      dropped: "The value of this match is dropped: its branches are side effects. Write a plain `if`/`else`.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isMatchCall(node)) return
        if (handlersOf(node).some((handler) => doesNothing(handler.value))) {
          context.report({ node, messageId: "noOp" })
          return
        }
        if (node.parent?.type === "ExpressionStatement") context.report({ node, messageId: "dropped" })
      },
    }
  },
})

const isOptionToArray = (node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  !node.callee.computed &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "Option" &&
  node.callee.property.type === "Identifier" &&
  node.callee.property.name === "toArray"

const noLoopOverOption = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Disallow a for-of loop over `Option.toArray(…)`: it runs at most once, as an `if`." },
    messages: {
      loop: "A loop over Option.toArray runs at most once: write `if (Option.isSome(x))` (or a check of the value itself).",
    },
  },
  create(context) {
    return {
      ForOfStatement(node) {
        if (isOptionToArray(node.right)) context.report({ node: node.right, messageId: "loop" })
      },
    }
  },
})

export default definePlugin({
  meta: { name: "adeptus" },
  rules: { "no-match-as-if": noMatchAsIf, "no-loop-over-option": noLoopOverOption },
})
