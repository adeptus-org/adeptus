import { Layer } from "effect"

// Server-only services for loaders and form actions: a Layer, or a function
// from the current Request to a Layer. This module never reaches the browser.
export const services = Layer.empty
