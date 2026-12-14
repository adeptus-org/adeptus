import { Schema } from "effect"
import { Route } from "@adeptus/core"

const trail = Route.define({
  params: Schema.Struct({ name: Schema.String }),
  search: Schema.Struct({
    view: Schema.Literals(["map", "notes"]),
  }),
})

export const tree = Route.tree([
  { path: "/trails/:name", route: trail },
])
