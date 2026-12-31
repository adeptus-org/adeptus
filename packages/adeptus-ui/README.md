# Adeptus UI

Use headless controls inside Adeptus templates. Each component exposes a scoped handle and functions for its parts. Your app owns the markup around those parts and the styling.

> **Experimental.** The behavior of every control (its state, ARIA, focus and keys) comes from [`@ui-sdk/core`](https://www.npmjs.com/package/@ui-sdk/core), a third-party library licensed under Apache-2.0 that is still in beta. `@adeptus/ui` adapts it to Adeptus templates: it chooses each part's element, wires its attributes, handlers and refs, and ties its lifetime to an Effect `Scope`. Because the SDK can change between betas, `@adeptus/ui` pins one exact version and moves to a new one only with a release of its own, after its part catalog and keyboard pattern tests pass. Expect breaking changes until the SDK reaches 1.0, which `@adeptus/ui` will then depend on with a caret range.

| `@adeptus/ui` | `@ui-sdk/core`        | `@adeptus/core` | `effect` |
| ------------- | --------------------- | --------------- | -------- |
| 0.10.0        | 0.1.0-beta.26 (exact) | 0.10.0          | ~4.2.0   |

Install the controls alongside Adeptus and Effect.

```sh
npm install effect@~4.2.0 @adeptus/core@0.10.0 @adeptus/ui@0.10.0
```

Import a control from its subpath, for example `import { Switch } from "@adeptus/ui/switch"`. Create the handle with `Switch.make` in a scoped service, then render `Switch.Root` and `Switch.Thumb` inside the handle’s `render` callback. Every `make` takes a required `id`: the server and the browser draw the parts with it, so give each control on a page its own fixed ID, such as `Switch.make({ id: "compact" })`.

Every control also has `local`, for a control owned by a single component: allocate `Switch.local({ id, checked })`, `Dialog.local({ id, open: false })` or `Tabs.local({ id, value })` in `Page.component`'s `state` initializer. Give each live control a distinct DOM ID that is stable across SSR and hydration. In a list, build it from the row's props, which `state` receives: `state: ({ id }: Row) => Button.local({ id: "remove-" + id })`. Draw the parts inside `render`, passing the current value and change callback, and update your state from the callback: a local control redraws only when its component does, so control every value it changes. The control starts when its first part mounts and releases its observers once none is mounted. A new component key creates a fresh instance. Use `.make` for a service-owned control with an explicit Effect scope and a `tick` subscription. A `make` control redraws only where a `Page.component` follows its tick, as in `follows: () => ({ invite: invite.tick })`; when it changes on the page and nothing draws it again within a second, it logs a warning naming its id.

A callback such as `onCheckedChange` or `onOpenChange` may return an Effect instead of running one: return `ui.state.update(…)` or `SubscriptionRef.set(…)` directly. The control runs it at once on a fiber of its own, with the services of whoever created it (the scope of `make`, or the page that draws a `local` control), and interrupts it when the control goes away. An action, such as a Menu's `onAction` or a Close part's `action`, may return an Effect too: the part stays pending until it ends, and a failure keeps it open with the error in its state.

When the URL controls a drawer, pass the decoded state to `sheet.render({ open, onOpenChange }, draw)` and update the URL in `onOpenChange`. You can omit `Drawer.Trigger`. Render `Drawer.Title` and `Drawer.Close` inside `Drawer.Content` so the drawer has a name and a way to dismiss it.

## Close a command palette before navigating

Since 0.7.1, closing a local dialog removes its content after the exit animation. That interrupts actions owned by local controls inside it. If `Command` closes its own dialog, code after the close in `onAction` may never run.

Keep `Dialog.Trigger` outside `Dialog.Content` so the dialog outlives the command. In the component below, `href` comes from the calling page's `page.href(…)`. The command closes the dialog and saves what to do next, as an Effect, in one update. The dialog runs it when closing finishes. Change `open` only through `show`: each call replaces `after`, so Escape or a reopen never repeats a command.

Removing the dialog while it closes also calls `onOpenChangeComplete(false)`. `Effect.yieldNow` lets that removal interrupt `after` before it starts.

```ts
import { Effect } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Command } from "@adeptus/ui/command"
import { Dialog } from "@adeptus/ui/dialog"

export const Palette = Page.component(
  {
    uses: { nav: Navigator },
    state: () => ({
      open: false,
      after: Effect.void,
      dialog: Dialog.local({ id: "search" }),
      command: Command.local({ id: "commands" }),
    }),
  },
  ({ href }: { href: string }, { nav }, ui) => {
    const { open, after, dialog, command } = ui.state.value
    const show = (open: boolean, after = Effect.void) => ui.state.update((s) => ({ ...s, open, after }))
    return dialog.render(
      {
        open,
        onOpenChange: (next) => show(next),
        onOpenChangeComplete: (shown) => (shown ? Effect.void : Effect.andThen(Effect.yieldNow, after)),
      },
      () =>
        ui.el(
          "div",
          {},
          Dialog.Trigger(ui, dialog, {}, "Search"),
          Dialog.Content(
            ui,
            dialog,
            {},
            Dialog.Title(ui, dialog, {}, "Commands"),
            command.render({ onAction: (value) => show(false, nav.go(value)) }, () =>
              Command.Root(
                ui,
                command,
                {},
                Command.Input(ui, command, { attrs: { "aria-label": "Find a command" } }),
                Command.List(ui, command, {}, Command.Item(ui, command, { slotProps: { value: href } }, "Open report")),
              ),
            ),
          ),
        ),
    )
  },
)
```

For a focus command, call `show(false)` and set `slotProps: { finalFocus: "#composer" }` on `Dialog.Content` for that close. Use `"trigger"` for ordinary dismissal. If the entire dialog disappears, hand the work to a longer-lived service, as in the next section.

## Keep a request running after its dialog closes

Closing the palette cancels what the palette started. When the rest of the page needs the result, give the request to a service instead. In this example, a layout's `provides` owns the export. The palette only starts it, and `ExportStatus` shows the result on every page of the layout.

```ts
import { Context, Effect, FiberHandle, Layer, Match, SubscriptionRef } from "effect"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { App, Page } from "@adeptus/core/web"
import { Command } from "@adeptus/ui/command"
import { Dialog } from "@adeptus/ui/dialog"

type Export =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Running" }
  | { readonly _tag: "Done"; readonly file: string }
  | { readonly _tag: "Failed" }

const make = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient
  const status = yield* SubscriptionRef.make<Export>({ _tag: "Idle" })
  const running = yield* FiberHandle.make()
  const request = client.post("/api/export").pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.matchEffect({
      onSuccess: (file) => SubscriptionRef.set(status, { _tag: "Done", file }),
      onFailure: () => SubscriptionRef.set(status, { _tag: "Failed" }),
    }),
  )
  const start = SubscriptionRef.set(status, { _tag: "Running" }).pipe(
    Effect.andThen(request),
    // A second start while one is running keeps the first.
    (job) => FiberHandle.run(running, job, { onlyIfMissing: true }),
    Effect.asVoid,
  )
  return { status, start }
})
class Exports extends Context.Service<Exports, Effect.Success<typeof make>>()("app/Exports") {
  static readonly layer = Layer.effect(Exports, make).pipe(Layer.provide(FetchHttpClient.layer))
}

const Palette = Page.component(
  {
    uses: { exports: Exports },
    state: () => ({
      open: false,
      dialog: Dialog.local({ id: "actions" }),
      command: Command.local({ id: "action-list" }),
    }),
  },
  (_: {}, { exports }, ui) => {
    const { open, dialog, command } = ui.state.value
    const show = (open: boolean) => ui.state.update((s) => ({ ...s, open }))
    return dialog.render({ open, onOpenChange: (next) => show(next) }, () =>
      ui.el(
        "div",
        {},
        Dialog.Trigger(ui, dialog, {}, "Actions"),
        Dialog.Content(
          ui,
          dialog,
          {},
          Dialog.Title(ui, dialog, {}, "Actions"),
          command.render({ onAction: () => Effect.andThen(exports.start, show(false)) }, () =>
            Command.Root(
              ui,
              command,
              {},
              Command.Input(ui, command, { attrs: { "aria-label": "Find an action" } }),
              Command.List(
                ui,
                command,
                {},
                Command.Item(ui, command, { slotProps: { value: "export" } }, "Export report"),
              ),
            ),
          ),
        ),
      ),
    )
  },
)

const ExportStatus = Page.component(
  { uses: { exports: Exports }, follows: ({ exports }) => ({ status: exports.status }) },
  (_: {}, __, ui, { status }) =>
    ui.el(
      "p",
      { role: "status" },
      Match.valueTags(status, {
        Idle: () => "",
        Running: () => "Exporting…",
        Done: ({ file }) => `Exported ${file}`,
        Failed: () => "The export failed",
      }),
    ),
)

const report = Page.define({ path: "/", view: (_, ui) => ui.el("main", {}, Palette(ui, {})) })
const settings = Page.define({ path: "/settings", view: (_, ui) => ui.el("main", {}, "Settings") })
const shell = App.layout({
  path: "/",
  provides: Exports.layer,
  pages: [report, settings],
  view: (_, ui) => ui.el("div", {}, ExportStatus(ui, {}), ui.outlet()),
})
export const app = App.define({ pages: [shell] })
```

`provides` on a page stops the request when the reader leaves that page. A full reload stops it in either case, so run work that must always finish on the server. To save a form, use the page's `actions`: a submitted action already continues after its dialog closes, and `RouterStatus` reports its status.

## Style a switch

Pass HTML attributes, listeners and refs in the part's `attrs` option. Use `slotProps` for inputs specific to a part, such as the tab value in `Tabs.Tab(ui, tabs, { slotProps: { value: "activity" }, attrs: { class: "tab" } }, "Activity")`.

```ts
import { Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

export const Compact = Page.component(
  {
    state: () => ({
      checked: false,
      toggle: Switch.local({ id: "compact", checked: false }),
    }),
  },
  (_, __, ui) => {
    const { checked, toggle } = ui.state.value
    return toggle.render(
      {
        checked,
        onCheckedChange: (value) => ui.state.update((s) => ({ ...s, checked: value })),
      },
      () =>
        Switch.Root(
          ui,
          toggle,
          { attrs: { class: "density", "aria-label": "Compact mode" } },
          Switch.Thumb(ui, toggle, { attrs: { class: "thumb" } }),
        ),
    )
  },
)
```

Render `Compact(ui, {})` in the page. The button has `role="switch"`, `data-slot="switch"` and `aria-checked="true"` or `"false"`. Its thumb has `data-slot="switch-thumb"`. Both parts carry either `data-checked` or `data-unchecked` as an empty attribute, so use a presence selector like `[data-checked]`. The switch emits no `data-state` attribute.

```css
.density {
  display: inline-flex;
  padding: 0.2rem 1.2rem 0.2rem 0.2rem;
  border: 0;
  border-radius: 1rem;
  background: #52606d;
}
.density[aria-checked="true"] {
  background: #09664b;
}
.density .thumb {
  width: 1rem;
  height: 1rem;
  background: white;
  border-radius: 50%;
}
.density .thumb[data-checked] {
  transform: translateX(1rem);
}
```

Set `disabled`, `readOnly` or `required` to add `data-disabled`, `data-readonly` or `data-required` to both parts. The button also exposes the matching `aria-disabled`, `aria-readonly` or `aria-required` attribute with the value `"true"`.

Native buttons and inputs inside `ui.el("fieldset", { disabled })` are disabled with it, so you do not need to disable each `Button` or `Input`. A control that holds a value, such as `Select` or `Slider`, reads the fieldset through its hidden input part. If you do not draw that part, pass `disabled` to `render` to get its `data-disabled` state and to disable parts that are not native buttons.

## Name a control

Text in the part, a label part such as `Select.Label`, or an `aria-label` in the part's `attrs` names a control. When a control has both a label part and an `aria-label`, the `aria-label` is its accessible name. Include the visible label's words in it so voice control still matches what people read.

## Enforce the controls with lint

`@adeptus/ui/lint` holds two lint rules for [Vite+](https://viteplus.dev). `adeptus-dom/no-raw-control` refuses a native control this package covers, such as `ui.el("button", …)`, and names the control to use. `adeptus-dom/no-imperative-dom` refuses building, querying, rewriting or wiring elements by hand, such as `querySelector` or `addEventListener("click", …)`. It allows a listener that `on` cannot replace when its options carry a `signal`: on the window, the document or `visualViewport`, with `capture: true`, or with `passive: true` for `wheel`, `touchstart` and `touchmove`.

The `app`, `spa` and `cloudflare` starters turn both on and check them with `npm run lint`. In an existing app, add them to `vite.config.ts` and run `npx vp lint src`:

```ts
import { adeptus } from "@adeptus/core/vite"
import { defineConfig } from "vite-plus"

export default defineConfig({
  plugins: [adeptus()],
  lint: {
    jsPlugins: ["@adeptus/ui/lint"],
    overrides: [
      {
        files: ["src/**"],
        rules: { "adeptus-dom/no-raw-control": "error", "adeptus-dom/no-imperative-dom": "error" },
      },
      // A canvas has no element tree for a view to describe.
      { files: ["src/chart/**"], rules: { "adeptus-dom/no-imperative-dom": "off" } },
    ],
  },
})
```

To allow an exception, turn the rule off for the files that need it, as the last override does for a canvas. The rules use Oxlint's JavaScript plugins, which are in alpha.

## Find selectors for other parts

| Part                                       | ARIA selector                                       | State selectors                                              |
| ------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------ |
| `Checkbox.Root`                            | `[aria-checked="true"]` or `[aria-checked="mixed"]` | `[data-checked]`, `[data-unchecked]`, `[data-indeterminate]` |
| `SegmentedControl.Item`                    | `[aria-checked="true"]`                             | `[data-checked]`, `[data-unchecked]`                         |
| `Toggle.Root`                              | `[aria-pressed="true"]`                             | `[data-pressed]`                                             |
| `Tabs.Tab`                                 | `[aria-selected="true"]`                            | `[data-selected]`                                            |
| `Accordion.Trigger`, `Collapsible.Trigger` | `[aria-expanded="true"]`                            | `[data-open]`, `[data-closed]`                               |
| `Dialog.Trigger`                           | `[aria-haspopup="dialog"]`                          | `[data-open]`, `[data-closed]`                               |

For any other part, locate its `data-slot` in the browser's Elements panel and watch its attributes as you interact. The installed SDK describes the naming conventions under “Naming” in `node_modules/@ui-sdk/core/docs/core.md`.

## Submit a control with a form

A control that holds a value, such as a switch, checkbox, radio group, select, slider or segmented control, has a hidden native input part (`Input`, `FormInput` or `HiddenInput`) that carries its `name` and current value into the form's `FormData`. Give the control a `name` and draw that part inside the `<form>`, next to the visible parts.

For `SegmentedControl`, `RadioGroup` and `Rating`, draw one `Input` per option with the same `slotProps.value` as its visible radio. The server checks the radio selected by `render({ value }, draw)`, so a native submission sends that value even before hydration.

```ts
const newsletter = Switch.local({ id: "newsletter", name: "newsletter", checked: false })
// Inside a form, within newsletter.render({ checked, onCheckedChange }, () => …)
Switch.Root(ui, newsletter, { attrs: { "aria-label": "Newsletter" } }, Switch.Thumb(ui, newsletter))
Switch.Input(ui, newsletter)
```

A checked switch submits `newsletter=on`, and an unchecked one submits nothing, like a native checkbox. Set `value` to submit something else, and `form` to tie the input to a form elsewhere on the page.

## Join a control to its group

A checkbox, a toggle or a menu that belongs to another control is made with that control's handle: a `Checkbox` with a `CheckboxGroup` as its `group`, a `Toggle` with a `ToggleGroup` as its `group`, a `Menu` with a `Menubar` as its `menubar` or with another `Menu` as its `parent`, and a `Toggle`, `ToggleGroup` or `RadioGroup` with a `Toolbar` as its `toolbar`. The group's value then says which boxes are checked or which buttons are pressed, and a box submits its `value` under the group's `name`. A menu's trigger becomes an item of the bar, or of the parent menu when it is drawn inside the parent's `Content`: the arrow keys open the submenu and come back from it, and its items' values go to the outermost menu's `onAction`. A toolbar's toggles and groups share its single tab stop and its arrow keys.

```ts
const toppings = CheckboxGroup.local({ id: "toppings", name: "toppings" })
const cheese = Checkbox.local({ id: "topping-cheese", value: "cheese", group: toppings })

const actions = Menu.local({ id: "row-actions" })
const move = Menu.local({ id: "row-move", parent: actions })

const format = Toolbar.local({ id: "format" })
const bold = Toggle.local({ id: "bold", toolbar: format })
```

## Choose a local or a scoped control

|             | `X.local({ id, … })`                | `X.make({ id, … })`                            |
| ----------- | ----------------------------------- | ---------------------------------------------- |
| Lives       | in one `Page.component`'s `state`   | in a layer, for as long as its `Scope`         |
| Draws again | when its component's state changes  | where a component follows `handle.tick`        |
| Use for     | a control only that component reads | a control several components or a service read |

Draw a scoped control in a `Page.component` that follows its tick, such as `follows: ({ settings }) => ({ invite: settings.invite.tick })`.

## Show a toast

`Toast` from `@adeptus/ui/toast` shows toasts as Effects. Draw a region with `Toast.make` and its parts once, then call `Toast.success("Saved")`, `Toast.error(…)` or `Toast.dismiss(id)` from any Effect. `Toast.track({ loading: "Saving", success: "Saved", error: "Not saved" })` follows an Effect from a loading toast to its outcome without changing its result. `Toast.makeToaster()` makes a second queue; pass its `toaster` to the region that shows it.

## Choose a part's element

Each part draws a fixed element that matches its role, listed below. A part with other elements of the same meaning lets a call pick one with `as`: titles and headings take any level, as in `Dialog.Title(ui, dialog, { as: "h1" }, "Invite")`, and a nested `NavigationMenu.Root` can be a `div` instead of a `nav`. Build your own primitive's parts with `createParts`, `partEl`, `whenPart`, `resolvePart` and `readPartState` from `@adeptus/ui/primitive`. A slot spec's `as` lists the elements a call may choose, `heading("h2")` makes a heading part, and `feature` names the feature from `@ui-sdk/core/renderer` that adds the slot, such as `toastProgress`, which the part registers before it is drawn.

## Every control and its parts

Each control is a subpath, such as `@adeptus/ui/select`, and its parts are functions on it. A part listed without an element draws only while it is shown, such as a dialog's content while it is open, or needs slot props to be drawn at all. Pagination steps are links while the control has `getHref` and buttons otherwise. Repeated parts, such as tabs, list items or toolbar buttons, need the slot props that tell them apart, such as a `value` or an `id`; parts drawn without them act as one element, and the browser's log says so. A part inside another part of the same control takes the props it shares with it from that part, as the SDK's adapters do: an accordion's header, trigger and panel take the `value` of the item they sit in, a toast's title, close button and progress bar take the toast's id, a tree item takes the item around it as its `parent`, a menu's radio item takes its radio group's `name`, and a select's or a combobox's item indicator takes its item's `value`. A part inside another control takes what the SDK says that control gives: a select's trigger inside a `Field`'s root leaves naming itself to the field's label. A prop given in `slotProps` wins. The SDK also keys each of a field's descriptions and errors by a value its adapters make for each one; give each of several `Field.Description` or `Field.Error` parts its own `value` in `slotProps`, since a key made from where a part is drawn would pass to another error once one before it is drawn or not.

| Control            | Parts                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Accordion`        | Header `h3`, Item `div`, Panel, Root `div`, Trigger `button`                                                                                                                                                                                                                                                                                                                                                                               |
| `AlertDialog`      | Backdrop, Close `button`, Content, Description `p`, Shortcut `span`, Title `h3`, Trigger `button`                                                                                                                                                                                                                                                                                                                                          |
| `Autocomplete`     | Arrow `span`, Clear `button`, Content, Empty `div`, Group `div`, GroupLabel `div`, Header `div`, Input `input`, Item `div`, ItemIcon `span`, ItemText `div`, Label `label`, List `div`, Separator `hr`, Status `div`, Trigger `button`, Viewport                                                                                                                                                                                           |
| `Avatar`           | Fallback `div`, Image `img`, Root `div`                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Button`           | Root `button`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `Calendar`         | Day, Grid `div`, Heading `h3`, MonthSelect `select`, Next `button`, Previous `button`, Root `div`, Week `div`, Weekday `div`, Weekdays `div`, YearSelect `select`                                                                                                                                                                                                                                                                          |
| `Carousel`         | Content `div`, Indicator `span`, IndicatorGroup `div`, Item `div`, Next `button`, PlayToggle `button`, Previous `button`, Root `div`, Viewport `div`                                                                                                                                                                                                                                                                                       |
| `Checkbox`         | Indicator `span`, Input `input`, Root `button`                                                                                                                                                                                                                                                                                                                                                                                             |
| `CheckboxGroup`    | Group `div`, GroupInput `input`                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Collapsible`      | Panel `div`, Root `div`, Trigger `button`                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ColorPicker`      | Area `div`, AreaCanvas `canvas`, AreaThumb `div`, ChannelInput `input`, EyeDropper `button`, HiddenInput `input`, Input `input`, Root `div`, Slider `div`, SliderThumb `div`, Swatch `div`, SwatchItem `button`, Swatches `div`                                                                                                                                                                                                            |
| `Combobox`         | Arrow `span`, Chip `div`, ChipRemove `button`, Chips `div`, ChipsOverflow `span`, Clear `button`, Content, Create, Empty `div`, FormInput `input`, Group `div`, GroupLabel `div`, Header `div`, Input `input`, Item `div`, ItemIcon `span`, ItemIndicator, ItemText `span`, Label `label`, List `div`, Root `div`, SelectAll, Separator `hr`, Status `div`, Trigger `button`, Value `span`, ValueIcon `span`, ValueInput `input`, Viewport |
| `Command`          | Empty `div`, Group `div`, GroupLabel `div`, Input `input`, Item `div`, ItemIcon `span`, ItemText `div`, List `div`, Page `div`, Root `div`, Separator `hr`, Shortcut `span`, Status `div`                                                                                                                                                                                                                                                  |
| `DateInput`        | HiddenInput `input`, Root `div`, Segment `input`, or `span` for the text between segments                                                                                                                                                                                                                                                                                                                                                  |
| `DatePicker`       | Clear `button`, Content, Day, Grid `div`, Heading `h3`, HiddenInput `input`, Hint `div`, Input `input`, MonthSelect `select`, Next `button`, Preset `button`, Previous `button`, Root `div`, Trigger `button`, Viewport, Week `div`, Weekday `div`, Weekdays `div`, YearSelect `select`                                                                                                                                                    |
| `Dialog`           | Backdrop, Close `button`, Content, Description `p`, Shortcut `kbd`, Title `h2`, Trigger `button`, Viewport                                                                                                                                                                                                                                                                                                                                 |
| `Drawer`           | Backdrop, Close `button`, Content, Description `p`, Handle `div`, Outlet `div`, Shortcut `span`, Title `h3`, Trigger `button`, Viewport                                                                                                                                                                                                                                                                                                    |
| `Field`            | Control `input`, Description `p`, Error, Label `label`, Root `div`                                                                                                                                                                                                                                                                                                                                                                         |
| `FieldGroup`       | Group `div`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `FieldSet`         | Description `p`, Legend `legend`, Set `fieldset`                                                                                                                                                                                                                                                                                                                                                                                           |
| `FileInput`        | Dropzone `div`, Input `input`, Item `div`, ItemRemove, List `div`, Root `div`, Trigger `button`                                                                                                                                                                                                                                                                                                                                            |
| `HoverCard`        | Arrow `span`, Content, Trigger `button`                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ImageCropper`     | Flip `button`, Grid `div`, Handle `div`, Image `img`, Root `div`, Rotate `button`, Selection `div`, Viewport `div`, Zoom `button`                                                                                                                                                                                                                                                                                                          |
| `Input`            | Root `input`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `InputGroup`       | Clear `button`, Group `div`                                                                                                                                                                                                                                                                                                                                                                                                                |
| `Label`            | Root `label`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Listbox`          | FormInput `input`, Group `div`, GroupLabel `div`, Item `div`, ItemIcon `span`, ItemIndicator `div`, Root `div`, Separator `hr`, ValueInput `input`                                                                                                                                                                                                                                                                                         |
| `Menu`             | Arrow `span`, CheckboxItem `div`, Content, ContextTrigger `div`, Group `div`, GroupLabel `div`, Item `div`, ItemIcon `span`, ItemIndicator, RadioGroup `div`, RadioItem `div`, Separator `hr`, Shortcut `span`, Trigger `button`, Viewport                                                                                                                                                                                                 |
| `Menubar`          | Root `div`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Meter`            | Indicator `span`, Label `label`, Root `div`, Track `div`, Value `div`                                                                                                                                                                                                                                                                                                                                                                      |
| `NavigationMenu`   | Content, Indicator `span`, Item `li`, Link `a`, LinkIcon `span`, List `ul`, Root `nav`, Trigger `button`, Viewport `div`                                                                                                                                                                                                                                                                                                                   |
| `NumberInput`      | Control `input`, Decrement `button`, Group `div`, HiddenInput `input`, Increment `button`, Root `div`, ScrubArea `div`, ScrubAreaCursor `div`                                                                                                                                                                                                                                                                                              |
| `OtpInput`         | Control `input`, Group `div`, Root `div`, Separator `hr`, Slot `div`                                                                                                                                                                                                                                                                                                                                                                       |
| `Pagination`       | Ellipsis `span`, First `a` or `button`, Item `div`, Last `a` or `button`, Link `a` or `button`, List `div`, Next `a` or `button`, Previous `a` or `button`, Root `nav`                                                                                                                                                                                                                                                                     |
| `PasswordInput`    | Control `input`, Root `div`, Toggle `button`                                                                                                                                                                                                                                                                                                                                                                                               |
| `Popover`          | Arrow `span`, Close `button`, Content, Description `p`, Shortcut `kbd`, Title `h3`, Trigger `button`, Viewport                                                                                                                                                                                                                                                                                                                             |
| `Progress`         | Indicator `span`, Label `label`, Root `div`, Track `div`, Value `div`                                                                                                                                                                                                                                                                                                                                                                      |
| `RadioGroup`       | Group `div`, Indicator `span`, Input `input`, Root `button`                                                                                                                                                                                                                                                                                                                                                                                |
| `Rating`           | Input `input`, Item `div`, Radio `input`, Root `div`                                                                                                                                                                                                                                                                                                                                                                                       |
| `Resizable`        | Handle `div`, Panel `div`, Root `div`                                                                                                                                                                                                                                                                                                                                                                                                      |
| `ScrollArea`       | Content `div`, Corner `div`, Root `div`, ScrollToEnd `button`, Scrollbar `div`, Thumb `span`, Viewport `div`                                                                                                                                                                                                                                                                                                                               |
| `SegmentedControl` | Indicator `span`, Input `input`, Item `button`, Root `div`                                                                                                                                                                                                                                                                                                                                                                                 |
| `Select`           | Arrow `span`, Clear `button`, Content, Empty `div`, FormInput `input`, Group `div`, GroupLabel `div`, Input `input`, Item `div`, ItemIcon `span`, ItemIndicator, ItemText `span`, Label `label`, List `div`, Root `div`, ScrollDownArrow `div`, ScrollUpArrow `div`, SelectAll, Separator `hr`, Status `div`, Trigger `button`, Value `div`, ValueIcon `span`, ValueInput `input`, Viewport                                                |
| `Separator`        | Root `div`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Slider`           | Control `div`, Indicator `div`, Input `input`, Root `div`, Thumb `div`, ThumbInput `input`, Track `div`, Value `output`                                                                                                                                                                                                                                                                                                                    |
| `Switch`           | Input `input`, Root `button`, Thumb `span`                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Tabs`             | Indicator `span`, List `div`, Panel `div`, Root `div`, Tab `button`, TabIcon `span`                                                                                                                                                                                                                                                                                                                                                        |
| `Textarea`         | Root `textarea`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `TimeInput`        | HiddenInput `input`, Root `div`, Segment `input`, or `span` for the text between segments                                                                                                                                                                                                                                                                                                                                                  |
| `Timeline`         | Connector `span`, Description `p`, Item `div`, Marker `span`, Root `div`, Time `div`, Title `h3`                                                                                                                                                                                                                                                                                                                                           |
| `Toast`            | Action `button`, Close `button`, Description `p`, List `div`, Progress, Region `div`, Root `div`, Title `h3`                                                                                                                                                                                                                                                                                                                               |
| `Toggle`           | Icon `span`, Root `button`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ToggleGroup`      | Group `div`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TokenInput`       | Editor `div`, FormInput `input`, Root `div`, Token `div`, TokenRemove `button`                                                                                                                                                                                                                                                                                                                                                             |
| `Toolbar`          | Button `button`, Group `div`, Input `input`, Link `a`, Root `div`, Separator `hr`                                                                                                                                                                                                                                                                                                                                                          |
| `Tooltip`          | Arrow `span`, Content `div`, Shortcut `kbd`, Trigger `button`                                                                                                                                                                                                                                                                                                                                                                              |
| `Tree`             | Checkbox `div`, Group `div`, Indicator `span`, Item `div`, Label `label`, Root `div`                                                                                                                                                                                                                                                                                                                                                       |
| `TriggerMenu`      | Content, Empty `div`, Group `div`, GroupLabel `div`, Hint `div`, Input `input`, Item `div`, ItemIcon `span`, List `div`, Separator `hr`, Status `div`                                                                                                                                                                                                                                                                                      |
| `Waterfall`        | Axis `div`, Bar `div`, Cell `div`, ColumnHeader `div`, HeaderRow `div`, Indicator `span`, Mark `div`, Root `div`, Row `div`, RowHeader `div`, Tick `div`                                                                                                                                                                                                                                                                                   |

See the [trajectory switch](https://github.com/adeptus-org/adeptus/tree/main/examples/orbit/src/map.ts) and [metric selector](https://github.com/adeptus-org/adeptus/tree/main/examples/orbit/src/telemetry.ts) in Orbit.

You can inspect a running control with [Adeptus DevTools](https://github.com/adeptus-org/adeptus/tree/main/packages/adeptus-devtools).
