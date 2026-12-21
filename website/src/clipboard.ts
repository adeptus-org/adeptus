// The copy buttons: each writes its text to the clipboard and says how that went in its
// live label for two seconds.
import { Effect, Option } from "effect"
import { Page } from "@adeptus/core/web"
import type { Child, LocalState } from "@adeptus/core/renderer/template"
import { Button } from "@adeptus/ui/button"

const write = (text: string) => Effect.tryPromise(() => navigator.clipboard.writeText(text))

/** Shows `message` in place of the button's label for two seconds. */
const announce = (state: LocalState<Copying>, message: string) =>
  state
    .update((s) => ({ ...s, message: Option.some(message) }))
    .pipe(
      Effect.andThen(Effect.sleep("2 seconds")),
      Effect.andThen(state.update((s) => ({ ...s, message: Option.none() }))),
    )

interface Copying {
  readonly message: Option.Option<string>
  /** How many times the clipboard refused and the code was selected for the reader. */
  readonly selected: number
  readonly copy: ReturnType<typeof Button.local>
}

/** Selects the code for the reader each time the clipboard refused it. */
const selectCode = Page.ref<HTMLElement, { readonly selected: number }>()((code, { selected }) =>
  Effect.sync(() => {
    if (selected === 0) return
    const selection = window.getSelection()
    selection?.selectAllChildren(code)
  }),
)

const icon = (ui: Page.TemplateUI, name: string) =>
  ui.el("span", { class: "icon", style: `--icon:url('/icons.svg#${name}')`, "aria-hidden": "true" })

/** A block of code under a header naming it, with a button that copies it, or selects it
 * when the clipboard refuses. */
export const CodeBlock = Page.component(
  {
    name: "CodeBlock",
    // Each block names its button's element with its own `id`.
    state: (): Copying => ({ message: Option.none(), selected: 0, copy: Button.local({ id: "copy-code" }) }),
  },
  (
    props: {
      readonly id: string
      readonly file: string
      readonly code: string
      /** What the button is called, from the words it shows. */
      readonly label: string
      readonly lines: ReadonlyArray<Child>
      readonly body: ReadonlyArray<Child>
    },
    _,
    ui,
  ) => {
    const { message, selected, copy } = ui.state.value
    const copied = write(props.code).pipe(
      Effect.andThen(announce(ui.state, "Copied")),
      Effect.catch(() =>
        ui.state
          .update((s) => ({ ...s, selected: s.selected + 1 }))
          .pipe(Effect.andThen(announce(ui.state, "Text selected"))),
      ),
    )
    return ui.el(
      "div",
      { class: "code-block" },
      ui.el(
        "div",
        { class: "code-header" },
        ui.el("span", { class: "filename" }, icon(ui, "terminal"), props.file),
        copy.render({}, () =>
          Button.Root(
            ui,
            copy,
            {
              attrs: {
                id: props.id,
                class: "copy enhanced",
                "data-copy": true,
                "aria-label": props.label,
                on: { click: () => copied },
              },
            },
            icon(ui, "copy"),
            ui.el(
              "span",
              { "aria-live": "polite" },
              Option.getOrElse(message, () => "Copy"),
            ),
          ),
        ),
      ),
      ui.el(
        "pre",
        { tabindex: 0, "aria-label": props.file },
        ...props.lines,
        ui.el("code", { ref: selectCode({ selected }) }, ...props.body),
      ),
    )
  },
)

/** The install command, with a button that copies it. */
export const InstallCommand = Page.component(
  {
    name: "InstallCommand",
    state: (): Copying => ({ message: Option.none(), selected: 0, copy: Button.local({ id: "copy-install" }) }),
  },
  ({ command }: { readonly command: string }, _, ui) => {
    const { message, selected, copy } = ui.state.value
    const copied = write(command).pipe(
      Effect.andThen(announce(ui.state, "Copied")),
      Effect.catch(() =>
        ui.state
          .update((s) => ({ ...s, selected: s.selected + 1 }))
          .pipe(Effect.andThen(announce(ui.state, "Text selected"))),
      ),
    )
    return ui.el(
      "div",
      { class: "install-command" },
      ui.el("code", { ref: selectCode({ selected }) }, command),
      copy.render({}, () =>
        Button.Root(
          ui,
          copy,
          {
            attrs: {
              class: "enhanced",
              "data-copy": true,
              "aria-label": "Copy install command",
              on: { click: () => copied },
            },
          },
          icon(ui, "copy"),
          ui.el(
            "span",
            { "aria-live": "polite" },
            Option.getOrElse(message, () => ""),
          ),
        ),
      ),
    )
  },
)

/** Copies a guide as Markdown, made when the reader asks for it. */
export const CopyPage = Page.component(
  {
    name: "CopyPage",
    state: (): Copying => ({ message: Option.none(), selected: 0, copy: Button.local({ id: "copy-page" }) }),
  },
  ({ markdown }: { readonly markdown: () => string }, _, ui) => {
    const { message, copy } = ui.state.value
    const copied = Effect.suspend(() => write(markdown())).pipe(
      Effect.andThen(announce(ui.state, "Copied")),
      Effect.catch(() => announce(ui.state, "Copy unavailable")),
    )
    return copy.render({}, () =>
      Button.Root(
        ui,
        copy,
        {
          attrs: {
            class: "copy-page enhanced",
            title: "Copy as Markdown",
            "aria-label": "Copy as Markdown",
            on: { click: () => copied },
          },
        },
        icon(ui, "copy"),
        ui.el(
          "span",
          { "aria-live": "polite" },
          Option.getOrElse(message, () => "Copy as markdown"),
        ),
      ),
    )
  },
)
