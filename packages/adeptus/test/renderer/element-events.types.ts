// Types only: a listener written on `el(tag, …)` is handed its event with the element
// it is written on as `currentTarget`, so reading a control's value needs no cast.
import { Context } from "effect"
import { uiIn } from "../../src/renderer/template"

const ui = uiIn(Context.empty())

export const input = ui.el("input", {
  on: {
    input: (event) => {
      const value: string = event.currentTarget.value
      const key: InputEvent["data"] = event.data
      return void [value, key]
    },
    keydown: (event) => void event.currentTarget.select(),
  },
})

export const select = ui.el("select", {
  on: { change: (event) => void event.currentTarget.selectedOptions },
})

export const dialog = ui.el("dialog", {
  on: {
    close: (event) => void event.currentTarget.returnValue,
    "app-ready": (event) => void event.currentTarget.showModal(),
  },
})

export const svg = ui.svg("circle", { on: { click: (event) => void event.currentTarget.r } })

export const wrong = ui.el("div", {
  on: {
    // @ts-expect-error A div has no value.
    click: (event) => void event.currentTarget.value,
  },
})

/** A handler written for any element still goes on any element. */
const anywhere = (event: MouseEvent) => void event.clientX
export const shared = [ui.el("button", { on: { click: anywhere } }), ui.el("a", { on: { click: anywhere } })]
