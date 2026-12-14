// A form posts with the fetch its context gives (FormAction.Fetch), and a request that
// does not come back keeps what went wrong underneath as its cause.
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { FormAction, FormRequestError } from "../src"

const rename = FormAction.define({ input: Schema.Struct({ title: Schema.String }), success: Schema.String, error: Schema.String })
const submit = rename.run({ url: new URL("https://forms.test/books"), intent: "rename", formData: new FormData() })

it("posts with the fetch the context provides", async () => {
  const sent: Array<string> = []
  const fetch = async (input: URL, init: RequestInit) => {
    sent.push(init.method + " " + input.pathname)
    return Response.json({ _tag: "Success", value: "Comets" }, { headers: { "content-type": "application/vnd.adeptus.action+json" } })
  }
  expect(await Effect.runPromise(submit.pipe(Effect.provideService(FormAction.Fetch, fetch)))).toBe("Comets")
  expect(sent).toEqual(["POST /books"])
})

it("keeps the cause of a request that did not come back", async () => {
  const offline = new TypeError("Failed to fetch")
  const failed = await Effect.runPromise(Effect.flip(submit.pipe(Effect.provideService(FormAction.Fetch, () => Promise.reject(offline)))))
  expect(failed).toBeInstanceOf(FormRequestError)
  expect(failed).toMatchObject({ status: 0, cause: offline })
  const html = () => Promise.resolve(new Response("<h1>Bad gateway</h1>", { status: 502, headers: { "content-type": "text/html" } }))
  const refused = await Effect.runPromise(Effect.flip(submit.pipe(Effect.provideService(FormAction.Fetch, html))))
  expect(refused).toMatchObject({ status: 502, cause: expect.stringContaining("HTTP 502") })
})
