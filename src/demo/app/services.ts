import { Layer } from "effect"
import { ProjectApiFake } from "../playground/api.fake"
import { SessionLive } from "./session"

/**
 * What the routes ask for in the browser: the API their queries read (the demo's, over
 * its Vite backend), and the session the router follows. No query is listed here: each
 * reads the API where it is read. What that API reads of the playground (the next
 * scenario, who is signed in, whether Alice's answer is held) is the entry's to give.
 */
export const ClientServices = Layer.merge(ProjectApiFake, SessionLive)
