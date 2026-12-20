import { Layer } from "effect"

// Server-only services. This module never reaches the browser.
// Built once per server entry. In Vite dev, old and new entries can overlap.
export const appLayer = Layer.empty
// Built for each request over appLayer: a Layer, or a function from the current
// Request to a Layer (a session, a client for the current user).
export const services = Layer.empty
