// The server: who may read and write, what a refused form says field by field, and
// where each write leads, with and without JavaScript.
import { afterEach, describe, expect, it } from "vite-plus/test"
import { makeEntry, origin, type Entry, Visitor } from "./support"

let entry: Entry
const visitor = () => {
  entry = makeEntry()
  return new Visitor(entry)
}
afterEach(() => entry?.dispose())

describe("signing in", () => {
  it("sends a visitor to the sign-in page and keeps a signed, HttpOnly session", async () => {
    const ada = visitor()
    const guarded = await ada.get("/tasks")
    expect(guarded.status).toBe(302)
    expect(guarded.headers.get("location")).toBe(origin + "/login")

    const refused = await ada.signIn("ada", "wrong")
    expect(refused.status).toBe(422)
    const page = await refused.text()
    expect(page).toContain('value="ada"')
    // The password is never echoed back.
    expect(page).not.toContain("wrong")
    expect(ada.cookies.size).toBe(0)

    const signedIn = await ada.signIn("ada", "lovelace-1815")
    expect(signedIn.status).toBe(303)
    expect(signedIn.headers.get("location")).toBe("/tasks")
    const [session, hint] = signedIn.headers.getSetCookie()
    expect(session).toMatch(/^tasks_session=[^;]+; Max-Age=604800; Path=\/; HttpOnly; SameSite=Lax/)
    expect(hint).toMatch(/^tasks_user=ada; Max-Age=604800; Path=\/; SameSite=Lax/)

    const list = await ada.get("/tasks")
    expect(list.status).toBe(200)
    const html = await list.text()
    expect(html).toContain("Signed in as ada")
    expect(html).toContain("Annotate the Menabrea paper")
    // A signed-in visitor has nothing to do on the sign-in page.
    expect((await ada.get("/login")).headers.get("location")).toBe(origin + "/tasks")
  })

  it("signs out by expiring both cookies", async () => {
    const ada = visitor()
    await ada.signIn("ada", "lovelace-1815")
    const out = await ada.post("/tasks", { intent: "signOut" })
    expect(out.status).toBe(303)
    expect(out.headers.get("location")).toBe("/login")
    expect(ada.cookies.size).toBe(0)
    expect((await ada.get("/tasks")).status).toBe(302)
  })

  it("refuses a session cookie that was changed, and ignores the readable one alone", async () => {
    const ada = visitor()
    await ada.signIn("ada", "lovelace-1815")
    const signed = ada.cookies.get("tasks_session") ?? ""
    const [body, mac] = decodeURIComponent(signed).split(".")
    const forged = btoa(atob(body.replace(/-/g, "+").replace(/_/g, "/")).replace('"ada"', '"eve"')).replace(/=+$/, "")
    ada.cookies.set("tasks_session", encodeURIComponent(forged + "." + mac))
    expect((await ada.get("/tasks")).status).toBe(302)

    // The readable cookie only tells the browser whose screens to draw.
    ada.cookies.delete("tasks_session")
    ada.cookies.set("tasks_user", "ada")
    expect((await ada.get("/tasks")).status).toBe(302)
    expect((await ada.read("/_data/tasks", {})).status).toBe(403)
  })
})

describe("tasks", () => {
  it("says which fields a native form refused, then creates, edits and deletes a task", async () => {
    const ada = visitor()
    await ada.signIn("ada", "lovelace-1815")

    const invalid = await ada.post("/tasks", { intent: "create", title: "  ", due: "2026-02-31" })
    expect(invalid.status).toBe(422)
    const page = await invalid.text()
    expect(page).toContain("Give the task a title.")
    expect(page).toContain("Use a date such as 2026-12-31.")
    expect(page.match(/aria-invalid="true"/g)).toHaveLength(2)

    const created = await ada.post("/tasks", { intent: "create", title: "  Proofread note G ", due: "2026-12-24" })
    expect(created.status).toBe(303)
    expect(created.headers.get("location")).toBe("/tasks")
    expect(await (await ada.get("/tasks")).text()).toContain("Proofread note G")

    const edited = await ada.post("/tasks/6", {
      intent: "edit",
      title: "Proofread notes F and G",
      notes: "Before Friday",
      due: "",
    })
    expect(edited.status).toBe(303)
    expect(edited.headers.get("location")).toBe("/tasks/6")
    const detail = await (await ada.get("/tasks/6")).text()
    expect(detail).toContain("Proofread notes F and G")
    expect(detail).toContain("Before Friday")

    const toggled = await ada.post("/tasks", { intent: "toggle", id: "6", done: "true" }, true)
    expect(toggled.status).toBe(200)
    expect(await toggled.json()).toMatchObject({ _tag: "Success", value: { id: "6", done: true } })

    const removed = await ada.post("/tasks/6", { intent: "remove", id: "6" })
    expect(removed.status).toBe(303)
    expect(removed.headers.get("location")).toBe("/tasks")
    expect((await ada.get("/tasks/6")).status).toBe(404)
  })

  it("answers the router with JSON and the refused fields with 422", async () => {
    const ada = visitor()
    await ada.signIn("ada", "lovelace-1815")
    const created = await ada.post("/tasks", { intent: "create", title: "Draw the diagram", due: "" }, true)
    expect(created.status).toBe(200)
    expect(created.headers.get("location")).toBeNull()
    expect(await created.json()).toMatchObject({
      _tag: "Success",
      value: { id: "6", title: "Draw the diagram", done: false },
    })
    expect((await ada.post("/tasks", { intent: "create", title: "", due: "" }, true)).status).toBe(422)
  })

  it("keeps each account's tasks to itself", async () => {
    const ada = visitor()
    const grace = new Visitor(entry)
    await ada.signIn("ada", "lovelace-1815")
    await grace.signIn("grace", "hopper-1906")

    const mine = await (await grace.read("/_data/tasks", {})).json()
    expect(mine.map((task: { readonly id: string }) => task.id)).toEqual(["4", "5"])
    expect((await grace.get("/tasks/1")).status).toBe(404)
    expect((await grace.read("/_data/task", { id: "1" })).status).not.toBe(200)
    expect((await grace.post("/tasks/1", { intent: "edit", title: "Mine now", notes: "", due: "" })).status).toBe(404)
    expect((await grace.post("/tasks", { intent: "remove", id: "1" })).status).toBe(404)
    expect(await (await ada.get("/tasks/1")).text()).toContain("Annotate the Menabrea paper")
    // Without a session the endpoints answer nothing.
    expect((await new Visitor(entry).read("/_data/tasks", {})).status).toBe(403)
  })

  it("refuses a form posted from another site", async () => {
    const ada = visitor()
    await ada.signIn("ada", "lovelace-1815")
    const response = await entry.handleRequest(
      new Request("http://tasks.test/tasks", {
        method: "POST",
        headers: { origin: "https://elsewhere.test", cookie: ada.cookie },
        body: new URLSearchParams({ intent: "create", title: "Injected", due: "" }),
      }),
    )
    expect(response?.status).toBe(403)
  })
})
