// The lint rules for an application's own code: each refuses a pattern the guides rule out,
// that the types, the build and the router let through or report without naming the cause.
// Vite+ and Oxlint load the plugin by name, so this module imports types only.
import type { Context, CreateRule, ESTree } from "vite-plus/lint/plugins"

/** How an application allows what a rule refuses, at the end of every message. */
const exception = (rule: string) =>
  ` If this file cannot follow the rule, turn "adeptus-app/${rule}" off for it in lint.overrides.`

const literal = (node: ESTree.Node | null | undefined) =>
  node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined

/** The name a property is written under, unless it is computed. */
const keyOf = (node: ESTree.Node) => {
  if (node.type !== "Property" || node.computed) return undefined
  return node.key.type === "Identifier" ? node.key.name : literal(node.key)
}

/** `Page.define` for that member expression, `fetch` for that identifier. */
const pathOf = (node: ESTree.Node): string | undefined => {
  if (node.type === "Identifier") return node.name
  if (node.type !== "MemberExpression" || node.computed || node.property.type !== "Identifier") return undefined
  const owner = pathOf(node.object)
  return owner === undefined ? undefined : `${owner}.${node.property.name}`
}

const methodOf = (node: ESTree.Node) =>
  node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier"
    ? node.property.name
    : undefined

/** The variable a name refers to when this file declares it. */
const declared = (context: Context, node: ESTree.Node, name: string) => {
  for (let scope: ReturnType<Context["sourceCode"]["getScope"]> | null = context.sourceCode.getScope(node); scope;) {
    const variable = scope.set.get(name)
    if (variable !== undefined) return variable.defs.length > 0 ? variable : undefined
    scope = scope.upper
  }
  return undefined
}

/** The path of a global such as `window.history.back`, without its `window.`; undefined when
 * the file declares or imports the name it starts with. */
const globalPath = (context: Context, node: ESTree.Node) => {
  const path = pathOf(node)
  if (path === undefined || declared(context, node, path.split(".", 1)[0] ?? path)) return undefined
  return path.replace(/^(?:window|globalThis|document)\.(?=location|history|fetch|EventSource|WebSocket)/, "")
}

const isFunction = (node: ESTree.Node) =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" || node.type === "FunctionDeclaration"

const insideFunction = (node: ESTree.Node) => {
  for (let at: ESTree.Node | null = node.parent; at; at = at.parent) if (isFunction(at)) return true
  return false
}

const isEl = (callee: ESTree.Node) =>
  (callee.type === "Identifier" && callee.name === "el") || methodOf(callee) === "el"

const declarations = new Set([
  "Page.define",
  "Page.component",
  "Page.template",
  "Page.ref",
  "Page.elementResource",
  "App.layout",
  "Route.define",
  "Query.define",
])

/** What a call declares: `Page.ref` for both `Page.ref(…)` and `Page.ref<…>()(…)`. */
const declarationOf = (call: ESTree.CallExpression): string | undefined => {
  const path = call.callee.type === "CallExpression" ? declarationOf(call.callee) : pathOf(call.callee)
  return path !== undefined && declarations.has(path) ? path : undefined
}

/** The innermost page, component, ref, route or query declaration around a node, and the option
 * of it the node is written in (`load` for all of `load: { run: … }`). */
const declarationAround = (node: ESTree.Node) => {
  let option: string | undefined
  for (let at: ESTree.Node | null = node.parent; at; at = at.parent) {
    if (at.type === "Property") option = keyOf(at)
    if (at.type !== "CallExpression") continue
    const name = declarationOf(at)
    if (name !== undefined) return { name, option }
    option = undefined
  }
  return undefined
}

/** What a string expression starts with, as far as its text is written in it. */
const startOf = (node: ESTree.Node): string | undefined => {
  if (node.type === "BinaryExpression" && node.operator === "+") return startOf(node.left)
  if (node.type === "TemplateLiteral") return node.quasis[0]?.value.cooked ?? undefined
  return literal(node)
}

/** Whether an expression joins a path of the app with values: `"/trails/" + name`. */
const buildsPath = (context: Context, node: ESTree.Node): boolean => {
  switch (node.type) {
    case "ConditionalExpression":
      return buildsPath(context, node.consequent) || buildsPath(context, node.alternate)
    case "LogicalExpression":
      return buildsPath(context, node.left) || buildsPath(context, node.right)
    case "Identifier": {
      const definition = declared(context, node, node.name)?.defs[0]?.node
      return (
        definition?.type === "VariableDeclarator" &&
        definition.parent?.type === "VariableDeclaration" &&
        definition.parent.kind === "const" &&
        definition.init != null &&
        definition.init.type !== "Identifier" &&
        buildsPath(context, definition.init)
      )
    }
    case "BinaryExpression":
    case "TemplateLiteral": {
      if (node.type === "TemplateLiteral" && node.expressions.length === 0) return false
      const start = startOf(node)
      return start !== undefined && /^\/(?!\/)/.test(start)
    }
    default:
      return false
  }
}

const navigations = new Set(["go", "navigate", "preload"])

const noBuiltHref: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow joining strings into the address of one of the app's pages." },
    messages: {
      built:
        "This joins strings into an address, so a renamed path or parameter breaks it unnoticed. Build it from the page: page.href(target, params), page.hrefSelf({ search }) or app.href(target, params)." +
        exception("no-built-href"),
    },
  },
  create(context) {
    return {
      Property(node) {
        if (keyOf(node) !== "href" || node.parent.type !== "ObjectExpression") return
        // A `link` of the head and a download name files, which no page declares.
        const names = node.parent.properties.map(keyOf)
        if (names.includes("rel") || names.includes("download")) return
        if (buildsPath(context, node.value)) context.report({ node: node.value, messageId: "built" })
      },
      CallExpression(node) {
        const [target] = node.arguments
        if (target === undefined) return
        const navigates = navigations.has(methodOf(node.callee) ?? "") || pathOf(node.callee) === "Route.redirect"
        if (navigates && buildsPath(context, target)) context.report({ node: target, messageId: "built" })
      },
    }
  },
}

const historyMoves = /^history\.(?:pushState|replaceState|back|forward|go)$/
const locationWrites = /^(?:window\.)?location(?:\.(?:href|pathname|search|hash))?$/

const noBrowserNavigation: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow navigating with the browser's history or location instead of the router." },
    messages: {
      history:
        '`{{name}}` moves the address without the router. Use the Navigator service: nav.go(href), nav.go(href, { history: "replace" }), nav.back or nav.forward; in a ref, tools.navigate(href).' +
        exception("no-browser-navigation"),
      location:
        "Writing `{{name}}` loads a new document and drops the app's state. Use nav.go(href) from the Navigator service, or tools.navigate(href) in a ref. To load a document on purpose, as after a sign-in, call location.assign(href), which the router leaves to the browser." +
        exception("no-browser-navigation"),
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = globalPath(context, node.callee)
        if (name !== undefined && historyMoves.test(name))
          context.report({ node, messageId: "history", data: { name } })
      },
      AssignmentExpression(node) {
        const name = globalPath(context, node.left)
        if (name !== undefined && locationWrites.test(name))
          context.report({ node, messageId: "location", data: { name } })
      },
    }
  },
}

const views = new Set(["Page.component", "Page.template", "Page.ref", "Page.elementResource"])
const requests = new Set(["fetch", "EventSource", "WebSocket", "XMLHttpRequest"])

const noFetchInView: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow requesting data from a view, a component or a ref." },
    messages: {
      fetch:
        "A view does not request data: this read is not cached, server-rendered or cancelled with its navigation. Declare it as the page's `load`, `query` or `resources`, and save with a FormAction." +
        exception("no-fetch-in-view"),
      live:
        "A view does not open `{{name}}`: the connection belongs to a service. Stream it into a SubscriptionRef of a service the page `provides`, and draw it from a component that `follows` it." +
        exception("no-fetch-in-view"),
    },
  },
  create(context) {
    const check = (node: ESTree.CallExpression | ESTree.NewExpression) => {
      const name = globalPath(context, node.callee)
      if (name === undefined || !requests.has(name)) return
      const around = declarationAround(node)
      if (around === undefined) return
      const drawn = around.option === "view" || around.option === "screens" || around.option === "head"
      if (!views.has(around.name) && !drawn) return
      const messageId = name === "EventSource" || name === "WebSocket" ? "live" : "fetch"
      context.report({ node, messageId, data: { name } })
    }
    return { CallExpression: check, NewExpression: check }
  },
}

const browserGlobals = new Set([
  "window",
  "document",
  "localStorage",
  "sessionStorage",
  "navigator",
  "location",
  "history",
  "matchMedia",
])
const loaders = new Set(["load", "query", "resources", "guard", "fetch"])

const noBrowserInLoader: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow reading browser globals in a loader, a query or a guard." },
    messages: {
      browser:
        "`{{name}}` does not exist where the server runs this `{{option}}`. Read the address from its `params`, `search` or `url`, and keep a browser value in a service the page `provides`." +
        exception("no-browser-in-loader"),
    },
  },
  create(context) {
    return {
      Identifier(node) {
        if (!browserGlobals.has(node.name)) return
        const { parent } = node
        // The name of a member or of an option, or a check that the global exists.
        if (parent.type === "MemberExpression" && parent.property === node && !parent.computed) return
        if (parent.type === "Property" && parent.key === node && !parent.shorthand) return
        if (parent.type === "UnaryExpression" && parent.operator === "typeof") return
        const { option, name } = declarationAround(node) ?? {}
        if (option === undefined || !loaders.has(option) || (name !== undefined && views.has(name))) return
        if (declared(context, node, node.name)) return
        context.report({ node, messageId: "browser", data: { name: node.name, option } })
      },
    }
  },
}

const noRunInView: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow running an Effect by hand where the framework runs it." },
    messages: {
      run:
        "`{{name}}` starts this Effect outside the page: it loses the page's services, its failures and its cancellation. Return the Effect and the framework runs it." +
        exception("no-run-in-view"),
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const name = pathOf(node)
        if (name === undefined || !/^Effect\.run(?:Sync|Promise|Fork|Callback)/.test(name)) return
        const around = declarationAround(node)
        // The callback of an observer or a widget is the browser's: a ref may run an Effect there.
        if (around === undefined || around.name === "Page.ref" || around.name === "Page.elementResource") return
        context.report({ node, messageId: "run", data: { name } })
      },
    }
  },
}

const cells = /^(?:Ref|SubscriptionRef|SynchronizedRef|MutableRef|PubSub|Queue)\.make(?:Unsafe)?$/
const collectionWrites = new Set(["set", "add", "delete", "clear"])

/** The mutable cell a module's constant holds: `Ref.makeUnsafe(…)` or `Effect.runSync(Ref.make(…))`. */
const cellOf = (node: ESTree.Node | null | undefined): string | undefined => {
  if (node?.type !== "CallExpression") return undefined
  const path = pathOf(node.callee)
  if (path === "Effect.runSync") {
    const [made] = node.arguments
    return made?.type === "CallExpression" && cells.test(pathOf(made.callee) ?? "") ? pathOf(made.callee) : undefined
  }
  return path !== undefined && cells.test(path) && (path.endsWith("Unsafe") || path === "MutableRef.make")
    ? path
    : undefined
}

const isEmptyCollection = (node: ESTree.Node | null | undefined) =>
  node?.type === "NewExpression" &&
  node.callee.type === "Identifier" &&
  (node.callee.name === "Map" || node.callee.name === "Set") &&
  node.arguments.length === 0

const noModuleState: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow mutable state in a module, which every request of a server shares." },
    messages: {
      state:
        "`{{name}}` lives in the module, so every visitor of the server shares it. Keep it in Page.component state, or in a SubscriptionRef of a service given with `provides`. Cache a read with Query.define." +
        exception("no-module-state"),
    },
  },
  create(context) {
    return {
      VariableDeclarator(node) {
        const { id, init } = node
        const statement = node.parent.parent
        const owner = statement?.type === "ExportNamedDeclaration" ? statement.parent : statement
        if (id.type !== "Identifier" || owner?.type !== "Program") return
        const report = () => context.report({ node, messageId: "state", data: { name: id.name } })
        if (cellOf(init) !== undefined) return report()
        const [variable] = context.sourceCode.getDeclaredVariables(node)
        if (variable === undefined) return
        const changed = variable.references.some(({ identifier }) => {
          const use = identifier.parent
          if (use === null || !insideFunction(identifier)) return false
          // `value ??= compute()` keeps one constant answer, computed when it is first read.
          if (use.type === "AssignmentExpression") return use.left === identifier && use.operator !== "??="
          if (use.type === "UpdateExpression") return true
          return (
            isEmptyCollection(init) &&
            use.type === "MemberExpression" &&
            use.parent.type === "CallExpression" &&
            use.parent.callee === use &&
            collectionWrites.has(methodOf(use) ?? "")
          )
        })
        if (changed) report()
      },
    }
  },
}

/** The value whose tag a test checks: `state` in `state._tag === "Ready"`, alone or in an `||`. */
const taggedIn = (context: Context, test: ESTree.Node): string | undefined => {
  if (test.type === "LogicalExpression" && test.operator === "||") {
    const left = taggedIn(context, test.left)
    return left !== undefined && left === taggedIn(context, test.right) ? left : undefined
  }
  if (test.type !== "BinaryExpression" || test.operator !== "===") return undefined
  const { left } = test
  return left.type === "MemberExpression" && methodOf(left) === "_tag" && literal(test.right) !== undefined
    ? context.sourceCode.getText(left.object)
    : undefined
}

const noTagChain: CreateRule = {
  meta: {
    type: "suggestion",
    docs: { description: "Disallow chains of `_tag` checks on one value in place of a Match." },
    messages: {
      chain:
        "These branches choose by the tag of `{{value}}`, and a tag added later falls through unnoticed. Use Match.valueTags({{value}}, { … }) with one handler per tag, or Match.value with Match.orElse when the rest share an answer." +
        exception("no-tag-chain"),
    },
  },
  create(context) {
    const check = (node: ESTree.ConditionalExpression | ESTree.IfStatement) => {
      const value = taggedIn(context, node.test)
      if (value === undefined || node.alternate?.type !== node.type) return
      if (taggedIn(context, node.alternate.test) !== value) return
      // The chain is reported once, where it starts.
      const { parent } = node
      const continues =
        parent.type === node.type && parent.alternate === node && taggedIn(context, parent.test) === value
      if (!continues) context.report({ node, messageId: "chain", data: { value } })
    }
    return {
      ConditionalExpression: check,
      IfStatement: check,
      SwitchStatement(node) {
        const { discriminant } = node
        if (discriminant.type !== "MemberExpression" || methodOf(discriminant) !== "_tag") return
        const value = context.sourceCode.getText(discriminant.object)
        context.report({ node, messageId: "chain", data: { value } })
      },
    }
  },
}

const random = /\b(?:Math\.random|randomUUID|Date\.now|performance\.now)\s*\(|\+\+/

const noRandomId: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Disallow an element or control id that differs between the server and the browser." },
    messages: {
      random:
        'This id is different on each drawing, so the browser cannot match the element the server drew. Use a fixed id, or build it from the row\'s props: Button.local({ id: "remove-" + id }).' +
        exception("no-random-id"),
    },
  },
  create(context) {
    return {
      Property(node) {
        if (keyOf(node) !== "id" || node.parent.type !== "ObjectExpression") return
        const call = node.parent.parent
        if (call.type !== "CallExpression") return
        const names =
          (isEl(call.callee) && call.arguments[1] === node.parent) ||
          (methodOf(call.callee) === "local" && call.arguments[0] === node.parent)
        if (names && random.test(context.sourceCode.getText(node.value)))
          context.report({ node: node.value, messageId: "random" })
      },
    }
  },
}

const readsData = new Set(["head", "actions", "view"])

/** A callback whose parameters TypeScript infers, so it types it in the order it is written. */
const isInferred = (node: ESTree.Node) =>
  (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") && node.params.length > 0

/** Whether a page learns its data only from a callback: a `success` schema says it in any order. */
const givesDataInOrder = (source: ESTree.Node) => {
  if (source.type !== "ObjectExpression") return isInferred(source)
  const run = source.properties.find((property) => keyOf(property) === "run")
  return (
    run?.type === "Property" &&
    isInferred(run.value) &&
    source.properties.every((property) => property.type === "Property" && keyOf(property) !== "success")
  )
}

const dataBeforeView: CreateRule = {
  meta: {
    type: "problem",
    docs: { description: "Require a `query` or `load` that takes parameters before the options that read its data." },
    messages: {
      order:
        "Move `{{source}}` above `{{reader}}`. TypeScript infers a page's options in order, so `data` is `unknown` in a `{{reader}}` written first." +
        exception("data-before-view"),
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = declarationOf(node)
        const [options] = node.arguments
        if ((name !== "Page.define" && name !== "App.layout") || options?.type !== "ObjectExpression") return
        let reader: string | undefined
        for (const property of options.properties) {
          const key = keyOf(property)
          if (property.type !== "Property" || key === undefined) continue
          const { value } = property
          if ((key === "query" || key === "load") && reader !== undefined && givesDataInOrder(value)) {
            context.report({ node: property, messageId: "order", data: { source: key, reader } })
            return
          }
          if (readsData.has(key) && isInferred(value)) reader ??= key
        }
      },
    }
  },
}

export const rules = {
  "no-built-href": noBuiltHref,
  "no-browser-navigation": noBrowserNavigation,
  "no-fetch-in-view": noFetchInView,
  "no-browser-in-loader": noBrowserInLoader,
  "no-run-in-view": noRunInView,
  "no-module-state": noModuleState,
  "no-tag-chain": noTagChain,
  "no-random-id": noRandomId,
  "data-before-view": dataBeforeView,
}
