// The request headers the server reads as lists, and the count of a version token,
// decoded with Schema instead of split by hand.
import { Option, Schema } from "effect"
import { expect, it } from "vitest"
import { CountedVersion } from "../src/core/cache/CacheContract"
import { Accept, IfNoneMatch, listed } from "../src/server/HeaderLists"

it("reads the media types an Accept header asks for, without parameters and in any case", () => {
  expect(listed(Accept, "text/html;q=0.9, Application/Vnd.Effect-Router.Action+JSON ; q=1,,")).toEqual([
    "text/html",
    "application/vnd.effect-router.action+json",
  ])
  expect(listed(Accept, null)).toEqual([])
})

it("reads the tags of If-None-Match as it compares them, weakly", () => {
  expect(listed(IfNoneMatch, ` W/"a1" , "b2",*`)).toEqual([`"a1"`, `"b2"`, "*"])
  expect(listed(IfNoneMatch, null)).toEqual([])
})

it("counts a version token, and nothing else", () => {
  const count = (token: string) => Option.map(Schema.decodeUnknownOption(CountedVersion)(token), ([n]) => n)
  expect(count("12.abc")).toEqual(Option.some(12))
  expect(count("")).toEqual(Option.none())
  expect(count("1.5.x")).toEqual(Option.none())
  expect(count("garbage")).toEqual(Option.none())
})
