import type { ErrorViewProps, ViewTools } from "../../../router/web"
import { dom } from "./dom.ui"

// The app's own screens for what no route draws: an address no route matches, a
// failure no page's error view takes, and a load with no loading view of its own.
// The same on the client and on a server.

export const notFoundView = (props: ViewTools) =>
  dom(props.document).errorScreen("Página no encontrada", "Ninguna ruta coincide con esta dirección.", null)

/** For any route's failure: it reads only the message every failure has. */
export const errorView = <E>(props: ErrorViewProps<E>) =>
  dom(props.document).errorScreen("No se pudo abrir esta página", props.error.message, props.retry)

export const loadingView = (props: ViewTools) => dom(props.document).loadingScreen()
