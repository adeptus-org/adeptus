// A server holding one total; a layout and its index page both read it through one
// query, and the page's actions change it optimistically. Every action's run and
// every load of the total waits for the test (`RouterApp.settle`).
import { Effect, Schema } from "effect"
import { Query, Route } from "../../packages/adeptus/src"
import type { AnyTree, holder } from "./app"

export interface Server {
  total: number
}

export const optimismTree =
  (server: Server, pages: { page?: unknown }) =>
  (held: ReturnType<typeof holder>): AnyTree => {
    const total = Query.define("tear/optimism/total", {
      success: Schema.Number,
      staleTime: "1 hour",
      fetch: () =>
        Effect.andThen(
          held("load total"),
          Effect.sync(() => server.total),
        ),
    })
    const input = Schema.Struct({ n: Schema.FiniteFromString })
    const step = (label: string, apply: (t: number) => number) =>
      Effect.andThen(
        held(label),
        Effect.sync(() => void (server.total = apply(server.total))),
      )
    const shell = Route.define({ id: "shell", query: () => Route.query(total, {}) })
    const page = Route.define({
      id: "page",
      query: () => Route.query(total, {}),
      actions: ({ action }) => ({
        add: action({
          input,
          optimistic: ({ data }) => data + 1,
          run: ({ input }) => step(`add #${input.n}`, (t) => t + 1),
        }),
        times: action({
          input,
          optimistic: ({ data }) => data * 10,
          run: ({ input }) => step(`times #${input.n}`, (t) => t * 10),
        }),
      }),
    })
    pages.page = page
    const more = Route.define({ id: "more", query: () => Route.query(total, {}) })
    return Route.tree([
      { path: "/total", layout: shell, index: page, children: [{ path: "more", route: more }] },
    ]) as unknown as AnyTree
  }
