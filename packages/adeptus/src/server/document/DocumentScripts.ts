import { Boolean as Bool, Option, Schema } from "effect"
import type { LateEntry } from "../../core/ServerPayload"
import type { ResourceState } from "../../core/route/Route"
import { escapeAttribute } from "../../renderer/Html"
import {
  applyPatchScript, endQueueScript, lateQueueScript, patchQueueScript, PAYLOAD_ID, takeEntryScript,
} from "../../screen/Transport"
import { serializeLate } from "./RenderPayload"

/** What the page needs before its first late entry: nothing, the queue that takes the
 * entries, or that queue and the patches of streamed regions too. */
export const Tail = /*#__PURE__*/ Schema.Literals(["None", "Queue", "QueueAndPatches"])
export type Tail = typeof Tail.Type

/** The scripts the page needs before its late entries. */
const tailScripts: Record<Tail, string> = {
  None: "",
  Queue: lateQueueScript,
  QueueAndPatches: `${lateQueueScript};${patchQueueScript}`,
}

/** The request boundary has already validated this CSP nonce. */
const nonceAttribute = (nonce: string | undefined) =>
  Option.match(Option.fromUndefinedOr(nonce), { onNone: () => "", onSome: (value) => ` nonce="${value}"` })

/** Install the queue before hydration can see the payload. The patch bootstrap
 * reads the very next element, even when the app renames the payload id. */
export const initial = (payload: string, tail: Tail, nonce?: string) => {
  const attr = nonceAttribute(nonce)
  const code = tailScripts[tail]
  return (code && `<script${attr}>${code}</script>`) +
    `<script type="application/json" id="${PAYLOAD_ID}"${attr}>${payload}</script>`
}

/** The same bootstrap in a shell drawn through a server DOM. */
export const appendInitial = (document: Document, payload: string, tail: Tail, nonce?: string) => {
  const script = (text: string) => {
    const element = document.createElement("script")
    for (const value of Option.toArray(Option.fromUndefinedOr(nonce))) element.setAttribute("nonce", value)
    element.textContent = text
    return element
  }
  const code = tailScripts[tail]
  Bool.match(code !== "", {
    onTrue: () => document.body.prepend(script(code)),
    onFalse: () => undefined,
  })
  const data = script(payload)
  data.type = "application/json"
  data.id = PAYLOAD_ID
  document.body.append(data)
}

export const end = (tail: Tail, nonce?: string) => Bool.match(tail === "None", {
  onTrue: () => "",
  onFalse: () => `<script${nonceAttribute(nonce)}>${endQueueScript}</script>`,
})

/** Every patch precedes the data that wakes its readers. Only JSON and
 * attributes carry dynamic values. The executable scripts are constant. */
export const late = (render: string, identity: string, nonce?: string) => {
  const attr = nonceAttribute(nonce)
  const renderAttr = escapeAttribute(render)
  return {
    patch: (id: string, state: ResourceState<unknown, unknown>["_tag"], html: string) =>
      `<template data-router-patch="${escapeAttribute(id)}" data-router-render="${renderAttr}" data-router-state="${state}">${html}</template>` +
      `<script${attr}>${applyPatchScript}</script>`,
    take: (entry: LateEntry["entry"], serverMillis: number) =>
      `<script type="application/json" data-router-late${attr}>${serializeLate({ render, identity, entry, serverMillis })}</script>` +
      `<script${attr}>${takeEntryScript}</script>`,
  }
}
