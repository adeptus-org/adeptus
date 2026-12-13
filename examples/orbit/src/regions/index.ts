import { Array, Effect, Match, Option, Result } from "effect"
import { RenderId, viewScope } from "@adeptus/core/renderer"
import { renderTemplate, type InvalidTemplate } from "@adeptus/core/renderer/template"
import { input, Phase, route, state } from "./fixture"
import { grouped } from "./grouped"
import { nested } from "./nested"
import { owned } from "./owned"
import { projected } from "./projected"
import { siblings } from "./siblings"
import groupedCode from "./grouped.ts?raw"
import css from "./grouped.css?raw"
import nestedCode from "./nested.ts?raw"
import ownedCode from "./owned.ts?raw"
import projectedCode from "./projected.ts?raw"
import siblingsCode from "./siblings.ts?raw"

import type { CaseId } from "./cases"
export { CaseId } from "./cases"
export { Phase }
const views = { nested, siblings, owned, projected, grouped } satisfies Record<CaseId, unknown>
const withoutImports = (code: string) => code.replace(/^import .*$/gm, "").trim()
export const source = {
  nested: withoutImports(nestedCode),
  siblings: withoutImports(siblingsCode),
  owned: withoutImports(ownedCode),
  projected: withoutImports(projectedCode),
  grouped: withoutImports(groupedCode) + "\n\n/* grouped.css */\n" + css.trim(),
} satisfies Record<CaseId, string>

export type Outcome =
  | { readonly ok: true; readonly html: string; readonly regions: readonly string[] }
  | { readonly ok: false; readonly reason: string; readonly detail: string }

const render = (id: CaseId, parent: Phase, child: Phase) =>
  renderTemplate(views[id], input(parent, child), {
    render: RenderId.make("isolated"),
    scope: viewScope("page", Option.some(route.id)),
    slots: { frame: Option.none(), outlet: Option.none() },
  })

const rejected = ({ reason, detail }: InvalidTemplate): Outcome => ({ ok: false, reason, detail })
export const probe = (id: CaseId, parent: Phase, child: Phase): Outcome =>
  Result.match(render(id, parent, child), {
    onFailure: rejected,
    onSuccess: ({ html, regions }) => ({ ok: true, html, regions: regions.map((r) => r.name) }),
  })

// Invoke the actual late HTML writer. The first draw may have accepted a
// template whose invalid region is reachable only from its ready branch.
export const patch = (id: CaseId, child: Phase): Outcome => {
  const { name, initial } = Match.value(id).pipe(
    Match.whenOr("projected", "owned", () => ({ name: "reading", initial: "Loading" }) as const),
    Match.orElse(() => ({ name: "mission", initial: child }) as const),
  )
  return Effect.gen(function* () {
    const { regions } = yield* Effect.fromResult(render(id, "Loading", initial))
    const writer = yield* Effect.fromOption(Array.findFirst(regions, (r) => r.name === name))
    return yield* writer.html(state(name, "Ready"))
  }).pipe(
    Effect.match({
      onFailure: (error) =>
        Match.value(error).pipe(
          Match.tag("InvalidTemplate", rejected),
          Match.tag("NoSuchElementError", (): Outcome => ({ ok: false, reason: "MissingWriter", detail: name })),
          Match.exhaustive,
        ),
      onSuccess: (html): Outcome => ({ ok: true, html, regions: [name] }),
    }),
    Effect.runSync,
  )
}
