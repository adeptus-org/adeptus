// The router's ids are said once (core/Ids): every schema that holds one holds that
// one, and the three the router counts are not each other's to the compiler.
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { NavigationId, RouteId, RunId, ScreenId } from "../../src"
import { ActionRun, LayoutScreen, LoadingScreen, Origin, ReadyScreen } from "../../src/core/router/screen/State"
import { ServerPayload } from "../../src/core/ServerPayload"
import { MountedLayout, MountedPage } from "../../src/dom/outlet/OutletPlan"

describe("the router's ids", () => {
  it("are the same schema wherever one is held", () => {
    expect(ReadyScreen.fields.screenId).toBe(ScreenId)
    expect(LoadingScreen.fields.screenId).toBe(ScreenId)
    expect(MountedPage.fields.screenId).toBe(ScreenId)
    expect(Origin.fields.id).toBe(NavigationId)
    expect(ActionRun.fields.id).toBe(RunId)
    expect(ReadyScreen.fields.routeId).toBe(RouteId)
    expect(LayoutScreen.fields.routeId).toBe(RouteId)
    expect(MountedLayout.fields.routeId).toBe(RouteId)
    expect(ServerPayload.fields.routeId.members[0]).toBe(RouteId)
  })

  it("are plain numbers as they run, so a state reads the same in a log and on the wire", () => {
    const screen = ScreenId.make(3)
    expect(screen).toBe(3)
    expect(JSON.stringify({ screen, navigation: NavigationId.make(4), run: RunId.make(5) })).toBe(
      '{"screen":3,"navigation":4,"run":5}',
    )
    expect(Schema.decodeUnknownSync(ScreenId)(3)).toBe(screen)
  })

  it("are not each other's to the compiler", () => {
    const screen = ScreenId.make(1)
    const navigation = NavigationId.make(1)
    const run = RunId.make(1)
    const ofScreen = (id: ScreenId) => id
    const ofNavigation = (id: NavigationId) => id
    const ofRun = (id: RunId) => id
    expect(ofScreen(screen)).toBe(1)
    // @ts-expect-error A navigation's id is not a screen's, though both are numbers.
    ofScreen(navigation)
    // @ts-expect-error A run's id is not a navigation's.
    ofNavigation(run)
    // @ts-expect-error A plain number is not a run's id until the router makes it one.
    ofRun(1)
  })
})
