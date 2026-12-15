/**
 * What the framework's own code shares across its packages and the entries it
 * generates: the payload a server render ships and how it is written, and the ids
 * of a render. Not public API: names and shapes change in any release, and the
 * API reference leaves this entry out. An application imports the public entries.
 */
export { InitialDatum, LateEntry, ServerPayload, ShippedEntry } from "./core/ServerPayload"
export { PAYLOAD_ID } from "./screen/Transport"
export { addressRenderIds, RenderIds, serializeLate, serializePayload } from "./server/document/RenderPayload"
export { DocumentParts } from "./server/document/Shell"
