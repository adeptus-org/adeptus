// A submission that was not saved says why by its own case: the fields the input
// schema refused (Invalid), the action's declared error (Refused), or only a message
// (Failed). A field can describe its issues accessibly.
import { Cause, Option } from "effect"
import { expect, it } from "vitest"
import { ActionDefect, ActionFailed, ActionRequestFailed, InvalidActionInput } from "../../src/core/errors"
import { RunId } from "../../src/core/Ids"
import { actionStatus } from "../../src/dom/view/ViewStatus"
import { Form } from "../../src/web"

const input = { title: "ab" }
const run = (error: InvalidActionInput | ActionFailed<unknown> | ActionRequestFailed | ActionDefect) =>
  Option.some({
    id: RunId.make(1),
    routeId: "edit",
    source: null,
    intent: "save",
    href: "/edit",
    status: "error" as const,
    input,
    error,
  })

it("tells refused fields, a declared refusal and a failure apart", () => {
  const issues = [
    { path: ["title"], message: "Expected at least 3 characters" },
    { path: ["tags", 0], message: "Unknown tag" },
  ]
  const invalid = actionStatus(run(new InvalidActionInput({ intent: "save", issue: "title", issues })))
  expect(invalid).toEqual({ _tag: "Invalid", input, issues })
  const refused = actionStatus(run(new ActionFailed({ intent: "save", error: { _tag: "Taken" } })))
  expect(refused).toEqual({ _tag: "Refused", input, error: { _tag: "Taken" } })
  // The request that never came back is no refusal of the action's own.
  const offline = actionStatus(
    run(new ActionRequestFailed({ intent: "save", status: 0, message: "Could not confirm the form submission." })),
  )
  expect(offline).toEqual({ _tag: "Failed", input, message: "Could not confirm the form submission." })
  expect(actionStatus(run(new ActionDefect({ intent: "save", cause: Cause.die("boom") })))._tag).toBe("Failed")

  const title = Form.field(invalid, { name: "title", id: "edit-title" })
  expect(title.invalid).toBe(true)
  expect(title.issues).toEqual([issues[0]])
  expect(title.control).toEqual({
    name: "title",
    id: "edit-title",
    "aria-invalid": "true",
    "aria-describedby": "edit-title-issues",
  })
  expect(Form.field(invalid, { name: "tags", id: "edit-tags" }).issues).toEqual([issues[1]])
  expect(Form.field(refused, { name: "title", id: "edit-title" }).control).toEqual({ name: "title", id: "edit-title" })
  expect(Form.field({ _tag: "Idle" }, { name: "title", id: "edit-title" }).invalid).toBe(false)
})
