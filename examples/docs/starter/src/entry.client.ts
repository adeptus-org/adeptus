import { start } from "adeptus/web"
import { app } from "./app"

const running = await start(app, { root: "#view" })
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())
