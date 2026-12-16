import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import { contractOf } from "../../src/web/HotPages"

class Items {
  readonly success = Schema.String
  run() {
    return Effect.succeed("items")
  }
  key() {
    return "items"
  }
  tags() {
    return [Query.tag("items")]
  }
}

const contract = (load: Items) => contractOf(Route.tree([{ path: "/", route: Route.define({ id: "items", load }) }]))

it("reloads on edits to a loader's prototype key or tags, but not a new instance of unchanged code", () => {
  class OtherKey extends Items {
    override key() {
      return "other"
    }
  }
  class OtherTags extends Items {
    override tags() {
      return [Query.tag("other")]
    }
  }
  const original = contract(new Items())
  expect(contract(new Items())).toBe(original)
  expect(contract(new OtherKey())).not.toBe(original)
  expect(contract(new OtherTags())).not.toBe(original)
})
