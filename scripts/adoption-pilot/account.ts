import { Schema } from "effect"
import { FormAction, Query, Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"

const profileTag = Query.tag("profile")
const Profile = Schema.Struct({ name: Schema.String })
export class MyProfile extends Query.Service<MyProfile>()("pilot/MyProfile", {
  success: Profile,
  error: Schema.String,
  staleTime: "1 minute",
  tags: () => [profileTag],
}) {}

export const profileRead = Query.endpoint(MyProfile, {
  path: "/data/my-profile",
  onTransportError: () => "Profile unavailable",
})
export const browserReads = MyProfile.toLayer(profileRead.fetch)
export const rename = FormAction.define({
  input: Schema.Struct({ name: Schema.Trim.check(Schema.isNonEmpty()) }),
  success: Profile,
  // A read-only account's rename is refused with 403.
  error: Schema.String.annotate({ httpApiStatus: 403 }),
})
export const profile = Route.define({
  id: "profile",
  query: () => Route.query(MyProfile, {}),
  actions: ({ action }) => ({
    rename: action({
      ...rename,
      optimistic: ({ input }) => ({ name: input.name }),
      invalidates: () => [profileTag],
    }),
  }),
})
export const tree = Route.tree([{ path: "/account", route: profile }])
class AccountRouter extends Router.Service<AccountRouter>()("pilot/Router", tree) {}
export const app = WebRouter.define({
  router: AccountRouter,
  pages: {
    profile: {
      views: {
        ready: Page.template(profile, (page, { el }) =>
          el(
            "main",
            {},
            el("h1", {}, page.data.name),
            el(
              "form",
              { method: "post", action: "/account" },
              el("label", {}, "Nombre", el("input", { name: "name", value: page.data.name })),
              el("button", { name: "intent", value: "rename" }, "Guardar"),
            ),
          ),
        ),
      },
    },
  },
})
