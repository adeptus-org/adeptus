import { Effect, Match, Schema } from "effect"
import type { Child } from "@adeptus/core/renderer/template"
import { Navigator, SubmitStatus, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Collapsible } from "@adeptus/ui/collapsible"
import { Input } from "@adeptus/ui/input"
import { ChangeRefused } from "./domain"
import { project } from "./routes"
import type { ProjectSection } from "./routes"

const names: readonly ProjectSection[] = ["notes", "members"]

/** The sections the address opens, each a disclosure: opening or closing one replaces
 * the address (`?open=notes`), so Back does not walk through every change. */
const Sections = Page.component(
  {
    uses: { navigator: Navigator },
    state: () => ({
      notes: Collapsible.local({ id: "section-notes" }),
      members: Collapsible.local({ id: "section-members" }),
    }),
  },
  (
    {
      open,
      hrefOf,
      sections,
    }: {
      readonly open: readonly ProjectSection[]
      readonly hrefOf: (open: readonly ProjectSection[]) => string
      readonly sections: Readonly<Record<ProjectSection, { readonly title: string; readonly content: Child }>>
    },
    { navigator },
    ui,
  ) =>
    ui.el(
      "div",
      {},
      ...names.map((name) => {
        const section = ui.state.value[name]
        return section.render(
          {
            open: open.includes(name),
            onOpenChange: (next) =>
              navigator.go(hrefOf(names.filter((each) => (each === name ? next : open.includes(each)))), {
                history: "replace",
              }),
          },
          () =>
            Collapsible.Root(
              ui,
              section,
              { attrs: { class: "notes-section", "data-section": name } },
              Collapsible.Trigger(ui, section, { attrs: { class: "notes-title" } }, sections[name].title),
              Collapsible.Panel(ui, section, { slotProps: { keepMounted: true } }, sections[name].content),
            ),
        )
      }),
    ),
)

type Submitter = "heart" | "toggle"

/** Tells the form how the action its button sent goes. */
const followSubmit = Page.ref<
  HTMLButtonElement,
  {
    readonly name: Submitter
    readonly update: (change: (s: FavoriteState) => FavoriteState) => Effect.Effect<void>
  }
>()((button, { name, update }, tools) =>
  Effect.sync(() =>
    tools.submitState(button, (state) => tools.run(update((s) => ({ ...s, status: { ...s.status, [name]: state } })))),
  ),
)

const failed = SubmitStatus.isAnyOf(["Invalid", "Refused", "Failed"])
const retryable = SubmitStatus.isAnyOf(["Refused", "Failed"])

const said = (state: SubmitStatus) =>
  SubmitStatus.match(state, {
    Idle: () => "",
    Pending: () => "Saving…",
    Succeeded: () => "",
    Invalid: () => "The change was not valid.",
    Refused: ({ error }) => (Schema.is(ChangeRefused)(error) ? error.message : "The change was refused."),
    Failed: ({ message }) => message,
  })

const idle: SubmitStatus = { _tag: "Idle" }
const statuses: Readonly<Record<Submitter, SubmitStatus>> = { heart: idle, toggle: idle }

const favoriteState = () => ({
  status: statuses,
  heart: Button.local({ id: "favorite-heart", type: "submit" }),
  toggle: Button.local({ id: "favorite-toggle", type: "submit" }),
  heartRetry: Button.local({ id: "favorite-heart-retry" }),
  toggleRetry: Button.local({ id: "favorite-toggle-retry" }),
  note: Input.local({ id: "favorite-note" }),
})
type FavoriteState = ReturnType<typeof favoriteState>

/** Two buttons of one intent: each says how its own submission goes, with a retry
 * that sends the form again with the same button. */
const FavoriteForm = Page.component(
  { state: favoriteState },
  (
    {
      action,
      favorite,
      intent,
    }: { readonly action: string; readonly favorite: boolean; readonly intent: { name: "intent"; value: "favorite" } },
    _,
    ui,
  ) => {
    const { status, heart, toggle, heartRetry, toggleRetry, note } = ui.state.value
    const feedback = (name: Submitter, retry: typeof heartRetry) => {
      const state = status[name]
      return [
        ui.el(
          "span",
          { class: "action-status source-status", role: "status", "data-for": name, "data-error": failed(state) },
          said(state),
        ),
        retry.render({}, () =>
          Button.Root(
            ui,
            retry,
            {
              attrs: {
                class: "source-retry",
                "data-for": name,
                hidden: !retryable(state),
                on: {
                  click: () =>
                    Match.value(state).pipe(
                      Match.tag("Refused", "Failed", ({ retry }) => retry()),
                      Match.orElse(() => undefined),
                    ),
                },
              },
            },
            "Retry",
          ),
        ),
      ]
    }
    return ui.el(
      "form",
      { class: "search favorite-form", method: "post", action },
      ui.el("input", { type: "hidden", name: "intent", value: "favorite" }),
      heart.render({}, () =>
        Button.Root(
          ui,
          heart,
          {
            attrs: {
              ...intent,
              class: "favorite-heart",
              "aria-label": "Favorite",
              ref: followSubmit({ name: "heart", update: ui.state.update }),
            },
          },
          favorite ? "♥" : "♡",
        ),
      ),
      ...feedback("heart", heartRetry),
      note.render({}, () =>
        Input.Root(ui, note, {
          attrs: { name: "note", placeholder: "Note (Enter submits with ♥)", "aria-label": "Note" },
        }),
      ),
      toggle.render({}, () =>
        Button.Root(
          ui,
          toggle,
          {
            attrs: {
              ...intent,
              class: "favorite-toggle",
              ref: followSubmit({ name: "toggle", update: ui.state.update }),
            },
          },
          favorite ? "Remove from favorites" : "Add to favorites",
        ),
      ),
      ...feedback("toggle", toggleRetry),
    )
  },
)

export const projectView = Page.template(project, (page, ui) => {
  const { el } = ui
  const { data } = page
  const content = (name: ProjectSection, pending: string) =>
    ui.stream(
      page.resources[name],
      {
        loading: () => el("span", { class: "resource-state" }, pending),
        error: (error) => el("span", { class: "resource-state", "data-error": "" }, error.message),
        ready: (items) =>
          el("ul", { class: "note-list" }, ...items.map((item) => el("li", { class: "note-item" }, item))),
      },
      { class: "notes-content", "aria-live": "polite" },
    )

  return el(
    "section",
    {},
    el(
      "div",
      { class: "detail-body" },
      el("h2", { class: "detail-heading", tabindex: -1, "data-router-focus": "" }, "Overview"),
      el("p", { class: "detail-summary" }, data.summary),
      el(
        "dl",
        { class: "detail-meta" },
        el("div", {}, el("dt", { class: "meta-label" }, "Year"), el("dd", { class: "meta-value" }, data.year)),
        el(
          "div",
          {},
          el("dt", { class: "meta-label" }, "Favorite"),
          el("dd", { class: "meta-value" }, data.favorite ? "Yes" : "No"),
        ),
      ),
      FavoriteForm(ui, {
        action: page.href(project, { id: page.params.id }),
        favorite: data.favorite,
        intent: page.intent("favorite"),
      }),
    ),
    Sections(ui, {
      open: page.search.open ?? [],
      hrefOf: (open) =>
        page.href(project, { id: page.params.id }, { search: { open: open.length ? open : undefined } }),
      sections: {
        notes: { title: "Project notes", content: content("notes", "Loading notes…") },
        members: { title: "Team", content: content("members", "Loading team…") },
      },
    }),
  )
})
