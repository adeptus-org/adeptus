import { createServerEntry } from "@adeptus/core/server"
import { app, queries } from "../src/app"
import { appLayer, options, services } from "../src/app.server"
import sessionActions from "../src/session.actions.server"
import taskActions from "../src/tasks.actions.server"

export const origin = "http://tasks.test"
/** What the router accepts in reply to a form it submits for the page. */
const actionMediaType = "application/vnd.adeptus.action+json"
const shell = '<!doctype html><html><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>'

/** The entry `adeptus sync` generates, with its own store: what the server runs. */
export const makeEntry = () =>
  createServerEntry(app, {
    ...options,
    appLayer,
    requestLayer: () => services,
    queries,
    actions: [...taskActions, ...sessionActions],
    requireEveryForm: true,
  })
export type Entry = ReturnType<typeof makeEntry>

/** A browser's cookie jar, by name. */
export class Visitor {
  readonly cookies = new Map<string, string>()
  constructor(readonly entry: Entry) {}

  get cookie() {
    return [...this.cookies].map(([name, value]) => name + "=" + value).join("; ")
  }

  keep(response: Response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";")
      const [name, value] = pair.split("=")
      if (/Max-Age=0/.test(line)) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    return response
  }

  async get(path: string) {
    const request = new Request(origin + path, { headers: { cookie: this.cookie, accept: "text/html" } })
    return this.keep(await this.entry.render(request, shell))
  }

  async read(path: string, args: object) {
    const url = origin + path + "?" + new URLSearchParams({ args: JSON.stringify(args) })
    const response = await this.entry.handleRequest(new Request(url, { headers: { cookie: this.cookie } }))
    if (!response) throw new Error("No endpoint answered " + path)
    return response
  }

  /** A native form submission, or the router's when `enhanced`. */
  async post(path: string, fields: Record<string, string>, enhanced = false) {
    const response = await this.entry.handleRequest(
      new Request(origin + path, {
        method: "POST",
        headers: { origin, cookie: this.cookie, ...(enhanced && { accept: actionMediaType }) },
        body: new URLSearchParams(fields),
      }),
    )
    if (!response) throw new Error("No action answered " + path)
    return this.keep(response)
  }

  signIn(name: string, password: string) {
    return this.post("/login", { intent: "signIn", name, password })
  }
}
