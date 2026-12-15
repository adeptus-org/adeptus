// What the router puts in a navigation and reads back: carried encoded, every field
// optional, and decoded once, where the history reads it, into a value whose fields
// are all there.
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { isLed, RouterInfo } from "../../src/core/Navigation"
import { envelopeOf, wrapInfo } from "../../src/navigation/browser/Envelope"
import { passesBlockers } from "../../src/navigation/Blockers"

describe("the router's info", () => {
  it("is made with every field there, each left out at its default", () => {
    expect(RouterInfo.make({})).toEqual({
      token: Option.none(),
      key: Option.none(),
      redirects: 0,
      afterAction: false,
      unblocked: false,
    })
    expect(RouterInfo.make({ token: Option.some("t"), redirects: 2 })).toMatchObject({
      token: Option.some("t"),
      redirects: 2,
      afterAction: false,
    })
  })

  it("decodes what a history carries, missing fields and a null key included, into required ones", () => {
    const decode = Schema.decodeUnknownSync(RouterInfo)
    expect(decode({})).toEqual(RouterInfo.make({}))
    expect(decode({ token: "t", key: null, afterAction: true })).toEqual(
      RouterInfo.make({ token: Option.some("t"), afterAction: true }),
    )
    expect(decode({ key: "link" }).key).toEqual(Option.some("link"))
  })

  it("travels the browser encoded and comes back as it left", () => {
    const info = RouterInfo.make({ token: Option.some("t"), key: Option.some("link"), redirects: 1 })
    const carried = wrapInfo(info, Option.some("marker"))
    // What the browser holds is plain data: no Option in it.
    expect(carried).toEqual({
      adeptus: { token: "t", key: "link", redirects: 1, afterAction: false, unblocked: false },
      commit: "marker",
    })
    expect(envelopeOf(carried)).toEqual({ adeptus: info, commit: Option.some("marker") })
    expect(wrapInfo(RouterInfo.make({}))).not.toHaveProperty("commit")
  })

  it("reads what another script put in a navigation as nothing of the router's", () => {
    const none = { adeptus: RouterInfo.make({}), commit: Option.none() }
    expect(envelopeOf(undefined)).toEqual(none)
    expect(envelopeOf({ adeptus: { redirects: "many" } })).toEqual(none)
    expect(envelopeOf("their own")).toEqual(none)
  })

  it("lets through, unasked, only what the router led or already asked about", () => {
    expect(passesBlockers(RouterInfo.make({}))).toBe(false)
    expect(passesBlockers(RouterInfo.make({ unblocked: true }))).toBe(true)
    expect(passesBlockers(RouterInfo.make({ redirects: 1 }))).toBe(true)
    expect(passesBlockers(RouterInfo.make({ afterAction: true }))).toBe(true)
    expect([isLed(RouterInfo.make({})), isLed(RouterInfo.make({ redirects: 1 }))]).toEqual([false, true])
  })
})
