// A failed submission says which fields were refused and the action's own error, not a
// single message, and a field can describe its issues accessibly.
import { Option } from "effect"
import { expect, it } from "vitest"
import { ActionFailed, InvalidActionInput } from "../src/core/errors"
import { RunId } from "../src/core/Ids"
import { actionStatus } from "../src/dom/view/ViewStatus"
import { Form } from "../src/web"

const run = (error: InvalidActionInput | ActionFailed<unknown>) => Option.some({
  id: RunId.make(1), routeId: "edit", source: null, intent: "save", href: "/edit", status: "error" as const, input: {}, error,
})

it("keeps the input schema's issues and the declared refusal on a failed status", () => {
  const issues = [{ path: ["title"], message: "Expected at least 3 characters" }, { path: ["tags", 0], message: "Unknown tag" }]
  const invalid = actionStatus(run(new InvalidActionInput({ intent: "save", issue: "title", issues })))
  expect(invalid).toMatchObject({ _tag: "Failed", issues, refusal: Option.none() })
  const refused = actionStatus(run(new ActionFailed({ intent: "save", error: { _tag: "Taken" } })))
  expect(refused).toMatchObject({ _tag: "Failed", issues: [], refusal: Option.some({ _tag: "Taken" }) })

  const title = Form.field(invalid, { name: "title", id: "edit-title" })
  expect(title.invalid).toBe(true)
  expect(title.issues).toEqual([issues[0]])
  expect(title.control).toEqual({ name: "title", id: "edit-title", "aria-invalid": "true", "aria-describedby": "edit-title-issues" })
  expect(Form.field(invalid, { name: "tags", id: "edit-tags" }).issues).toEqual([issues[1]])
  expect(Form.field(refused, { name: "title", id: "edit-title" }).control).toEqual({ name: "title", id: "edit-title" })
  expect(Form.field({ _tag: "Idle" }, { name: "title", id: "edit-title" }).invalid).toBe(false)
})
