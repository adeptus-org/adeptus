# effect-router

Un router sobre la Navigation API y Effect, rehecho a partir de la primera iteración de Codex
(el primer commit) según la revisión.

## Cómo correrlo

```sh
npm install
npm run dev        # la demo en http://localhost:5173
npm run dev:ssr    # la misma, con la primera pantalla renderizada en el servidor: http://localhost:5174
npm run check      # tipos (tsc) y tests unitarios (vitest), incluidos los de las revisiones (test/review, test/review-a9f6224); lo que una revisión mostró que compilaba sin deber es ahí un test negativo de tipos (`@ts-expect-error`)
npm run e2e        # la demo en Chromium y WebKit, en los dos modos de commit, y su primera pantalla renderizada en el servidor
npm run review     # pruebas de navegador, caché y liberación de recursos
npm run qa:public  # escenarios de la demo de mercados con datos controlados
npm run qa:public:live  # REST y WebSocket reales de Coinbase, en Chromium y WebKit
npm run qa:stream  # orden de llegada del HTML, hidratación, foco y navegación
npm run demo:stream  # ficha con controles para liberar las operaciones en localhost:4187
```

`npm run e2e` usa los navegadores de Playwright: `npx playwright install chromium webkit` la primera vez.

El demo de comercio Switchyard Supply se abre con `npm run dev:supply`. Incluye navegación, SSR y perfiles de red reproducibles. [Guía del demo](supply/README.md)

## Cómo se usa

Una app es un valor: `WebRouter.define` junta el mapa de sus URLs (qué ruta hay en cada path, qué layout
envuelve cada página y cuál es la página inicial de cada rama), la página de cada ruta y sus pantallas
propias. El cliente y el servidor montan ese mismo valor. Una ruta no tiene dirección propia: dice qué
carga y cómo; la app le da su path y su lugar. Las rutas no tocan el DOM (un servidor, un enlace o un
test pueden importarlas sin traer vistas); las vistas importan sus rutas, para sus tipos y sus enlaces.

```ts
// app/projects/routes.ts: qué carga una ruta, sin dirección
import { Route } from "effect-router"            // aquí: src/router
export const project = Route.define({
  id: "project",                                  // estable: las pantallas y las páginas se buscan por id
  params: Schema.Struct({ id: ProjectId }),       // los params de su path, los de sus layouts incluidos
  load: ({ params }) => Route.query(ProjectById, { id: params.id }),
})
```

```ts
// app/projects/detail.view.ts: cómo se ve, tipado por su ruta y su estado
import type { Page } from "effect-router/web"     // aquí: src/router/web
import { project } from "./routes"

export const projectView: Page.View<typeof project> = ({ document, data, params, href }) => {
  const title = document.createElement("h1")
  title.textContent = data.title
  const link = document.createElement("a")
  link.href = href(projectEdit, { id: params.id })   // donde la app la monta: /projects/<id>/editar
  …
}
export const projectLoading: Page.View<typeof project, "loading"> = ({ document, params }) => …
```

```ts
// app/app.ts: la app, el mapa de sus URLs
import { WebRouter } from "effect-router/web"

export const app = WebRouter.define({
  routes: [
    { path: "/", route: catalog },
    {
      path: "/projects/:id",                      // los de arriba, absolutos
      layout: projectLayout,
      index: project,                             // la página del layout en su propio path
      children: [
        { path: "editar", route: projectEdit },   // los de abajo, relativos a su layout
        { path: "responsable", route: projectOwner },
      ],
    },
    { path: "/activity", route: activity },
  ],
  pages,                                          // pages.ts, o en línea
  screens: { notFound: notFoundView, error: errorView, loading: loadingView },   // opcionales: los del router por defecto
})

app.href(projectEdit, { id })                     // /projects/<id>/editar, antes de montar nada
app.href(project, { id }, { search: { open: ["notes"] } })
```

```ts
// app/pages.ts: cómo se ve cada ruta, una página por id
import { Motion, Page } from "effect-router/web"

export const pages = {
    catalog: { views: { ready: catalogView } },
    "project-layout": { views: { ready: projectLayoutView } },   // las hijas del layout, con la suya
    project: {
      views: { ready: projectView, loading: projectLoading, error: projectError },
      transitions: { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) },
    },
    activity: {
      views: { ready: Page.lazy(() => import("./activity/activity.view").then((m) => m.activityView)), loading: activitySkeleton },
    },
    // …una por cada ruta del árbol, por su id, hijas y nietas incluidas
}
```

El mapa se resuelve una vez, en `define` (`Route.tree` en el core): el path de cada ruta es el de sus
layouts y el suyo, y sus params tienen que ser los del schema de la ruta: `:slug` donde el schema dice
`id`, o un layout cuyo `:id` la hija no nombra, no compila. Dos páginas que reclaman las mismas URLs
(`/` dos veces, `/projects/:id` y `/projects/:slug`, una hija `editar` de `/projects/:id` y una hoja
`/projects/:id/editar`) hacen que `define` lance `InvalidTree` con las dos y sus paths, también si
llegaron por un spread o desde JavaScript; el orden del array no decide nada. Un layout y su `index`
comparten path (una sola selección), y un segmento fijo gana a un param: `/projects/new` antes que
`/projects/:id`. El mismo mapa sirve para matchear y para los enlaces, en el servidor y en el
navegador. Cada app tiene el suyo: dos apps pueden montar la misma ruta bajo paths distintos, y cada una
da su dirección. Un enlace se pide por la ruta de destino, que tipa sus params y su `search`: con
`app.href(ruta, params)` fuera de una vista, y con `props.href(ruta, params)` dentro, que es el de la app
que la monta y deja importar la ruta de otra feature sin importar `app.ts`. Una ruta que la app no monta
es `RouteNotMounted`, un `HrefError`: `href` lo lanza, `hrefResult` lo da en el `Result` y `link` en
el canal `E`. Sin web, `Router.make({ routes: Route.tree([...]) })` hace lo mismo. El árbol también dice qué rutas son
layouts: en el router de la app (`WebRouter.Of<typeof app>`), `screen.layouts` solo tiene las rutas que
el mapa monta como `layout`, cada una tipada por la suya.

Una página por id: si falta una, si sobra una (escrita en el record, traída con un spread o en una
variable) o si una vista pide props que su ruta no da, no compila. Una vista escrita en línea dentro de
`define` infiere sus props por ruta y estado. Las páginas también pueden vivir en un `pages.ts` propio:
ahí cada vista nombrada se anota con `Page.View<typeof ruta, estado>`, y las claves se comprueban al
pasar el objeto a `define`. `pages` puede ser también un `Effect` que las hace, con servicios propios (el
idioma de una petición): se hace en cada montaje, y en el servidor en cada petición.

`define` es síncrono y no construye nada: cada montaje (y cada petición del servidor) arma su propia
tabla de vistas, con el estado de sus imports lazy. Las carpetas de `src/demo` (una por feature, con
sus rutas, queries y vistas al lado) son una recomendación: el router recibe valores importados y
funciona con cualquier organización.

Con Effect, el router de la app es una `Layer` con scope: al construirse monta el outlet y escucha las
navegaciones; al cerrarse el scope lo desmonta y para sus listeners y fibras. Necesita su plataforma
(el historial, `Navigation`; el store, `Store`; el documento, `Dom`), los servicios de los loaders y lo
que pidan sus páginas, y falla tipado en `E`: `InvalidPages` (las páginas no son una por ruta, o dos
rutas del árbol comparten un id), `InvalidRoutes` (un layout y una ruta bajo él declaran el mismo
`intent`) o `RootNotFound`. `WebRouter.platform(options)` arma la plataforma por defecto, y falla con
`NavigationUnsupported` (el navegador no tiene la Navigation API) o `NoDocument`.

```ts
// entry.client.ts, con Effect
import { WebRouter } from "effect-router/web"

const AppLive = WebRouter.layer(app, { root: "#view", hydrate: true }).pipe(
  Layer.provide(ClientServices),
  Layer.provideMerge(WebRouter.platform({ storage: "session", navigationMode: "auto" })),
)

const program = Effect.gen(function*() {
  const router = yield* WebRouter.typed(app)          // tipado por la app; muere con RoutesMismatch si no es con la que se construyó
  yield* router.navigate(app.href(project, { id }))   // Effect<Committed | DocumentLoad, NavigationAborted | OriginError<…>>
})

Effect.runFork(program.pipe(
  Effect.provide(AppLive),
  Effect.scoped,
  Effect.catchTag("NavigationUnsupported", (error) => /* dibuja otra cosa */ Effect.void),
))
```

El tipo del router de una app es `WebRouter.Of<typeof app>`. Sin Effect, `start` es esa misma Layer
construida sobre `WebRouter.platform`, en un scope propio, con Promises:

```ts
// entry.client.ts, con Promises
import { start } from "effect-router/web"

const running = await start(app, { root: "#view", hydrate: true, provide: ClientServices })  // rechaza con el error de arranque
await running.navigate(app.href(project, { id }))   // resuelve con Committed | DocumentLoad, rechaza con el error tipado
await running.back(); await running.forward(); await running.reload()
running.subscribe((state) => …); running.snapshot(); running.router   // el servicio de Effect
await running.dispose()                        // cierra el scope: lo que estaba en curso y lo que se pida después rechaza con AppDisposed
```

`provide` es obligatorio cuando las rutas o las páginas piden servicios. Las opciones del montaje son
`root`, `hydrate`, `onScreen`, `pendingAfter`, `focus` y `renderer`. La opción `renderer` personaliza
la preparación y la transición del commit. Para conservar la carga de módulos lazy se usa
`prepare: views.prepare`. El servicio que dibuja las vistas se elige en la composición de capas.

Las de `WebRouter.platform`: `storage` (`session` por defecto, `local`, `memory`), `navigationMode`
(`auto` por defecto, `native`, `emulated`), `navigation`, que reemplaza el historial del navegador (por
ejemplo `Navigation.layerMemory(url)` en un test), y `document` y `base`, que dicen en qué documento se
dibuja (el de la página por defecto) y contra qué se resuelven las direcciones de las vistas (la del
historial). El historial y el storage son los de la ventana de ese documento. Cada `platform` arma su
propio store. Sobre el historial del navegador también da `BrowserNavigation`, cómo hace commit (el
panel de la demo lo muestra); con un `navigation` propio, o con opciones que sólo se conocen al
ejecutar, su tipo no lo promete. `start` recibe las opciones del montaje y las de `platform`.

Con `provideMerge`, lo demás que corre la app (un panel que invalida queries) lee el mismo store y el
mismo historial que el router. Una app que ya tiene su plataforma la da en lugar de `platform`:

```ts
const platform = Layer.mergeAll(
  Store.layer.pipe(Layer.provide(appKeyValueStore)),
  Dom.layer({ document, base: () => new URL(document.baseURI) }),
).pipe(Layer.provideMerge(Navigation.layerBrowser()))
const AppLive = WebRouter.layer(app, { root: "#view" }).pipe(
  Layer.provide(ClientServices),
  Layer.provideMerge(platform),
)
```

Lo que la Layer cose (`Navigation`, `Store`, `Renderer`, `Dom`, `Outlet`, `Transitions`, `Views`) sigue disponible en
`src/router/advanced` y `src/router/web/advanced`, y `Router.make` sigue sirviendo para tests en memoria.

### Elegir el renderer de vistas

`ViewRenderer` es el servicio que usan tanto el outlet del navegador como el handler del servidor.
El módulo `renderer/template` implementa `Page.template`, `Page.screen` y la adopción de su HTML.
Es el renderer predeterminado. Una aplicación puede declarar su propia capa y usarla en ambos puntos de entrada.

```ts
import { Layer } from "effect"
import { ViewRenderer } from "effect-router/renderer"
import { renderer } from "./my-views"

export const ViewsLive = Layer.succeed(ViewRenderer, renderer)

// entry.client.ts
const ClientLive = WebRouter.layer(app, { root: "#view", hydrate: true }).pipe(
  Layer.provide(ViewsLive),
)

// entry.server.ts
const handle = ServerRouter.handler(app, { template, requestLayer: () => ViewsLive })
```

Con la API de Promises, `start(app, { root: "#view", hydrate: true, provide: ViewsLive })`
instala la misma capa. Si las rutas también necesitan servicios, se combinan con `Layer.mergeAll`.
Un renderer con dependencias puede adquirirlas en `Layer.effect`. En el servidor, `requestLayer`
mantiene vivos esos servicios hasta que termina o se cancela el cuerpo de la respuesta.

- **Montaje.** `mount(view, props, existing)` devuelve un nodo. Si el HTML del servidor corresponde
  a esta vista, recibe su raíz en `existing`. Un framework con montaje asíncrono puede devolver un
  contenedor estable, suscribirse a `props.onUpdate` en las vistas listas y liberar su instancia
  al abortarse `props.signal`. Los layouts y frames deben exponer sus puntos de inserción al devolver el nodo.
- **SSR opcional.** `render(view, input, target)` devuelve un Effect con el HTML. Para adoptar la raíz
  se incluyen los atributos de `rootAttributes(target)`. Un layout coloca `target.slots.outlet` en
  su elemento `data-router-outlet` y un frame coloca `target.slots.frame` en `data-router-slot`.
  Un renderer que necesita un estado de hidratación propio puede serializarlo junto al HTML.
- **Recursos tardíos.** La entrada de la query viaja al Store por el transporte del router.
  Si el renderer quiere enviar HTML tardío, marca el contenedor con los atributos de
  `regionAttributes(target.render, id, "Loading")` y devuelve en `regions` el nombre del recurso,
  ese mismo `id` y la función que dibuja su contenido. Un renderer que devuelve solo `{ html }`
  recibe las actualizaciones de datos en el cliente a través de la ruta.

Para escribir vistas con la sintaxis de otro framework, `rendererViews<Descripción>()` enlaza
cada vista con una descripción que el renderer reconoce y conserva los tipos de la ruta.
El [ejemplo con Effect UI](test/view-renderer-layer.test.ts) usa `HtmlServer.renderToHtml`,
`HtmlHydrate.hydrateEffect` y `root.setProps` sobre la misma ficha. Si se mezclan familias de
vistas, el adaptador puede delegar las que no reconoce al `renderer` de `renderer/template`,
incluidas las pantallas predeterminadas del router.

### Vistas lazy

Cualquier vista de `views` puede ser `Page.lazy(() => import(…))`. En una navegación `when-ready`, al
reconocer la ruta, el router carga en paralelo los datos y los módulos de la página y de sus layouts
(`Renderer.prepare`); el commit espera ambos. Si el loader va bien pero el módulo falla, pasa lo mismo
que con un error en origen: la URL y la pantalla siguen donde estaban, el historial no crece y el enlace
muestra `ViewUnavailable` con su reintento; al reintentar, los datos aún frescos salen del store y se
crea una sola entrada. Atrás, una recarga y un commit `immediate` no pueden esperar: se dibujan con la
pantalla de carga o la de error de la app (`screens`, con reintento) mientras el módulo no está. Un módulo cargado se
guarda; uno que falló se pide otra vez en el siguiente intento.

### Datos de una query (`Route.query`)

Una ruta puede leer sus datos de una query en vez de un loader propio. Las queries son del router y sus
entradas viven en el mismo `Store` que todo dato: una sola política de frescura, un fetch compartido por entrada, invalidación por entrada o
por query, frescura HTTP, storage entre pestañas y optimistas que no cuentan dos veces. La ruta no
escribe `key`, `staleTime` ni `tags` (no compila si los escribe): son de la query.

Su `load` devuelve `Route.query(Q, args)` en lugar de un Effect: la entrada de la query **es** el dato
de la ruta (`Route.query` arma el par query + args, sin ejecutar nada). El router llama a `load` antes
de cargar para saber qué entrada lee, para armar la clave, compartir el fetch y saber en el servidor
qué puede pintar. Los args se comprueban con el `args` de la query: un param mal escrito o un arg que
no encaja no compilan.

Por eso el cuerpo de la función `load` tiene que ser puro, devuelva lo que devuelva: el router puede
llamarla más de una vez (para saber qué lee y para cargar). El trabajo va dentro del Effect
(`Effect.suspend`, `Effect.gen`), que corre una vez por carga.

```ts
// app/catalog/routes.ts: la query al lado de la ruta que la lee
import { Query, Route } from "effect-router"     // aquí: src/router

export const CatalogList = Query.define("demo/CatalogList", {
  args: { q: Schema.String },
  success: Schema.Array(ProjectCard),
  error: CatalogUnavailable,
  staleTime: "10 seconds",
  tags: () => ["projects"],
  fetch: ({ q }) => Effect.flatMap(ProjectApi, (api) => api.list(q)),   // `q` tipado por `args`
})

export const catalog = Route.define({
  id: "catalog",
  search: Schema.Struct({ q: Schema.optional(Schema.String) }),
  load: ({ search }) => Route.query(CatalogList, { q: search.q ?? "" }),
})

// un resource es la misma sintaxis: cada uno llega por su lado y comparte su entrada
resources: ({ data }) => ({
  notes: Route.query(NotesOf, { artwork: data.artwork }),
  members: Route.query(MembersOf, { artwork: data.artwork }),
}),

// en cualquier otra parte, con el Store del router
yield* CatalogList.get({ q })           // lo fresco, o lo carga (compartido)
yield* CatalogList.invalidate({ q })    // o sin args: todas las entradas de la query
```

Una query hecha con `Query.define` no tiene Layer ni registro: agregarla no toca nada más. Su `fetch`
lee lo que necesita (`ProjectApi`) de donde se lee: el load de una ruta, un resource, `get`, la petición
de un servidor, con lo que un guard le haya dado a la rama. Eso es lo que la ruta, `get` y el handler
del servidor piden a la app, además del Store: `CatalogList.get` pide `ProjectApi | Store`, y como la app
ya da `ProjectApi`, no hay nada más que proveer. En un test basta un `Layer.mock(ProjectApi, { list })`
y un `Store.layerMemory`. Una query hecha de otras (`ProjectWithOwner`, que lee `ProjectById.get` y
`OwnerOf.get` en su `fetch`) pide lo que piden ellas, y queda vieja cuando una de ellas cambia.

El Store comparte cada carga: la primera lectura de una entrada la empieza con sus servicios, y las
demás la esperan, aunque esa primera se vaya. Esa primera lectura le **presta** sus servicios a la carga:
si se va mientras la carga corre (se interrumpe, o se cierra la Layer que le dio una conexión), espera a
que la carga termine antes de irse, así que lo que la carga usa se libera después de su último uso, y
las lecturas que se le unieron reciben esa misma respuesta. Una lectura que solo se unió a una carga no
presta nada y se va enseguida. Dentro del router, los servicios que da un guard viven lo que su rama y
sus cargas (los préstamos de la rama), y en el servidor los de `requestLayer` hasta que termina el cuerpo
de la respuesta. Si un dato cambia con un servicio dentro de la misma
sesión (el idioma, la región), ese valor tiene que estar en los `args`: inyectarlo no cambia la clave.

`Query.Service` es para el caso en que una Layer tiene que ser dueña del fetcher: uno que adquiere algo
al construirse (una conexión, un pool) que se reutiliza entre cargas, y lo libera al cerrarse. Una
conexión que el API toma prestada y devuelve dentro de un mismo fetch también sirve con `define`.

```ts
class Reports extends Query.Service<Reports>()("app/Reports", { args: { id: Schema.String }, success: Report }) {
  static readonly layer = this.toLayer(Effect.map(Pool, (pool) => ({ id }) => pool.report(id)))
}
```

Esa Layer tiene que vivir tanto como quien la lee: alrededor del router o, en el servidor, en
`requestLayer`. Al cerrarse interrumpe y espera sus fetches en curso antes de liberar lo que adquirió,
y un fetch pedido después muere con `QueryLayerClosed`. Un fetch lee primero los servicios de quien lo
corre y después los que tenía la Layer al construirse; lo que el fetcher adquirió al construirse queda
fijo.

Cuánto se reutiliza una entrada lo dice la respuesta de su API, no la query: sin `staleTime`, la query
toma el `Cache-Control` que el fetch pasa a `respond` (`max-age`, `stale-while-revalidate`,
`no-cache` con `ETag`, `no-store`), y si la respuesta no dice nada, cada lectura vuelve a preguntar y
la caché HTTP del navegador decide. Una entrada `no-cache` se pinta al instante y se revalida detrás
(un `304` si no cambió); una query que no debe verse vieja (precios, permisos) pone
`whenStale: "wait"` y la navegación espera esa respuesta. En la demo, el proyecto viene así:
`private, no-cache` con un `ETag` de su revisión. La primera pantalla que dibujó el servidor no se
vuelve a preguntar al hidratar; la siguiente visita sí. `staleTime` es para fuentes que no son HTTP (IndexedDB, un
cálculo, un fake en un test). Una respuesta `no-store` solo se comparte con quien la pidió mientras
está en curso (el layout y la página a la vez): no se guarda en el Store, ni en el historial aunque
la ruta tenga `persist`, ni dentro de un `load` compuesto. Un `load` que lee queries no tiene tiempo
propio más allá del de ellas: se reutiliza lo que dure la más corta (y su `staleTime`, si es menor).

La clave de una entrada es el nombre de la query y sus args en JSON canónico (`{a,b}` y `{b,a}` son la
misma): dos queries con el mismo nombre son una sola caché. El fetch recibe, además de los args, lo que recibe un loader: `signal`, `cache` y `respond`
(para `freshness: "http"` en la query). El `signal` es de esa carga: se aborta cuando termina o cuando
se interrumpe. Cada carga y cada acción corre además en un `Scope` propio: lo que adquiere
(`Effect.acquireRelease`) se libera al terminar, no al cerrar el router (lo que da un guard vive con
su rama). Sus spans cuelgan del span de la navegación o la acción que las pidió, y cada navegación
empieza su propia traza. Las entradas responden al tag de su query y a sus `tags`, así
que una acción puede invalidarlas con `invalidates`. Una invalidación (`ProjectById.invalidate`) de una
entrada que la pantalla muestra la vuelve a cargar enseguida y el cambio llega en el sitio; una que no
se ve se carga antes de dibujarse (el caso de Codex: leer 1, salir, cambiar a 2 e invalidar, volver:
se ve 2). Los optimistas de las acciones son los del `Store` (`patch`/`keep`), sobre la clave de la
entrada. F5 y Atrás usan el snapshot de la entrada del historial (`persist`), con la versión de su
clave. La decisión de dejar las queries de effect/ui está en [NOTES.md](NOTES.md).

### La regla: dónde va cada dato

- **Crítico (retiene el commit):** `load`. Una query, `Route.query(Q, args)`, o un Effect libre,
  que es el escape solo cliente: el servidor no lo dibuja y no se guarda en el historial.
- **De segundo plano (no lo retiene, llega solo):** `resources`, solo `Route.query(Q, args)`, que
  también carga el servidor (en la primera pantalla o en streaming).
- **Solo del navegador y no crítico** (un borrador en IndexedDB, la ubicación, un SDK del navegador):
  en la vista.

### Datos que se arman con varias queries: una query compuesta

Lo crítico de una ruta es siempre una query con nombre: `load: ({ params }) => Route.query(Q, args)`.
Si el dato se arma con varias (el proyecto y su dueño), se escribe una **query compuesta**: una query
cuyo `fetch` hace `get` de otras. No hay queries anónimas dentro del `load`.

```ts
export const ProjectWithOwner = Query.define("demo/ProjectWithOwner", {
  args: { id: ProjectId },
  success: ProjectOwner,          // lo único que cruza desde el servidor
  error: ProjectFailure,
  staleTime: "1 minute",
  fetch: ({ id }) => Effect.gen(function*() {
    const project = yield* ProjectById.get({ id })                  // se une al fetch del layout
    const owner = yield* OwnerOf.get({ artwork: project.artwork })   // arranca apenas llega el proyecto
    return { title: project.title, name: owner.name, role: owner.role }
  }).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)),
})
// Pide lo que piden sus piezas (ProjectApi): nada que registrar. El Store es siempre el del router.

load: ({ params }) => Route.query(ProjectWithOwner, { id: params.id }),
```

- El Store sabe con qué se armó cada entrada: si el proyecto o el dueño cambian o se invalidan, la
  compuesta queda vieja, y si está en pantalla se recarga en el sitio (lo que no cambió sale de
  memoria). Su vigencia es la más corta entre la suya y la de sus piezas.
- El servidor la dibuja y manda solo su entrada, codificada con su `success` (nunca el proyecto ni el
  dueño completos), con lo que se armó (`builtFrom`), para que el cliente también se entere de un
  cambio a una pieza. El cliente la adopta y dibuja sin pedir nada.
- En la demo, la pestaña "Responsable" (`/projects/:id/responsable`) es así: el email que la API da
  del responsable nunca cruza.
- Un `load` que devuelve un Effect suelto (sin `Route.query`) es solo del cliente: el servidor no lo
  dibuja, y no se guarda en la entrada del historial.
- `resources` acepta solo `Route.query`: cada resource es la entrada de una query, con sus Schemas
  (se comparte, se manda en streaming, se guarda), que también carga el servidor. Lo asíncrono que es
  solo del navegador y no crítico (un borrador en IndexedDB, la ubicación, un SDK del navegador) es
  trabajo de la vista; lo que tiene que bloquear, un `load` con un Effect libre.
- `persist: true` es solo una política, sin Schemas en la ruta: la entrada del historial guarda los
  datos y los resources de la ruta que son queries, cada uno con el `success` de su query.
- Lo que un Schema marca como secreto (`Schema.Redacted`, en los `args`, `success` o `error` de una
  query) nunca sale del servidor: una pantalla cuyos datos lo tienen la dibuja el cliente, y un
  resource que lo tiene no se manda, ni en streaming, ni se carga en el servidor. El servidor lo avisa
  una vez por query.

### Guards y sesión

Un guard corre antes de que su rama lea nada (sus datos, los de sus hijas, sus resources, una acción
enviada a ella), padre → hijo y en orden. Deja pasar dando servicios a la rama, falla con un error
tipado (en el origen o el destino, como una carga) o redirige:

```ts
const requireUser = Route.guard(Effect.gen(function*() {
  const user = yield* (yield* Session).current           // la sesión de la app
  if (!user) return yield* Route.redirect(login, { search: { next: "/" } })   // o un string: Route.redirect("/login")
  return Context.make(CurrentUser, user)                  // lo que da a la rama
}))

Route.define({ id: "project-layout", guards: [requireUser, requireMember], … })
```

Lo que da un guard lo usan los siguientes y toda la rama, y la app ya no tiene que darlo (no
compila al revés: una ruta fuera de la rama sí lo pide). Un redirect en un clic termina en el destino
sin dejar la dirección protegida en el historial y resuelve `router.navigate` una vez; en Atrás, una
recarga o la primera pantalla la reemplaza; en el servidor es un 302. `Route.redirect(ruta, params)`
lleva a una ruta de la app, con sus params y `{ search }` tipados por ella, a la dirección donde el árbol
del router la monta; una ruta que el árbol no monta es un defecto, no una navegación. Entre hijas de un
mismo layout sus guards no se repiten.

El guard recibe `scope` para finalizadores del intento de navegación, que se ejecutan al
terminar el render, cancelar o interrumpir. En una acción ese scope dura hasta que termina
el envío. Para un servicio que la rama va a usar, `Effect.acquireRelease` dentro del guard
adquiere en `branchScope`. El layout conserva ese servicio entre hijas. Al salir, la última
acción o carga que todavía lo usa libera el servicio. En SSR ambos scopes duran hasta que
termina o se cancela el cuerpo de la respuesta.

Si el finalizador de un guard usa un servicio adquirido por un guard anterior, debe esperar a que
termine ese uso antes de devolver el control. Por ejemplo, puede esperar `yield* audit.get({})`.
Si reparte el trabajo entre fibras hijas, debe esperar a las que usan el servicio. Un trabajo que
deba sobrevivir al guard necesita un scope propio que mantenga vivas sus dependencias.

En una acción, un rechazo del guard llega como
`ActionGuardFailed` con el `routeId` y el error original. `ActionRedirected` lleva el `href`
del destino. El error declarado por el propio `run` sigue llegando como `ActionFailed`.

Quién es la sesión lo dice la app, no un guard: `Session.SessionIdentity` (con `Session.fromRef` sobre
el `SubscriptionRef` de la sesión, o `Session.fixed` por petición en un servidor). Cuando cambia, sin
navegar, el router no muestra nada más de la sesión anterior: rota su Store (memoria, cargas en vuelo,
storage y versiones), interrumpe las acciones y los guards anteriores, borra sus formularios pendientes
y vuelve a decidir la pantalla con la nueva identidad. En la demo, el panel cambia entre Alice y Bob, y puede retener la respuesta de Alice.

Un resource también puede ser una query (`notes: Route.query(NotesOf, { artwork: data.artwork })`):
se guarda como la entrada de la query, compartida por cualquier ruta que la lea con cualquier nombre.

### Primera pantalla en el servidor

`ServerRouter.handler(app, { template })` recibe un `Request` y devuelve un
`Effect<Response>`. La demo de proyectos y la de mercados comparten sus vistas entre
servidor y navegador. Para dibujar la ficha, la ruta declara la query en `resources`
y la vista selecciona qué HTML se ve en cada estado.

```ts
const detailView = Page.template(detail, (page, ui) =>
  ui.el("section", {},
    ui.el("h1", {}, page.data.market.id),
    ui.stream(page.resources.trades, {
      loading: () => ui.el("p", { role: "status" }, "Cargando operaciones…"),
      ready: trades => tradesTable(ui.el, page.data.market, trades),
      error: error => ui.el("p", { role: "alert" }, error.message),
    }),
  ),
)
```

`trades`, el argumento de `ready` y el de `error` se infieren de la ruta. El
servidor escribe los elementos como HTML y escapa el texto y los atributos. Si
la query ya terminó, la tabla viaja en la primera pantalla. Si sigue pendiente,
el servidor manda la ficha con su indicador de carga y mantiene abierta la
respuesta. Al resolver la query, envía un `<template data-router-patch>` con la
tabla y la entrada JSON tipada para el Store. El pequeño script del documento
inserta el fragmento aunque el módulo de la app todavía esté descargándose.
Con `hydrate: true`, el router enlaza la vista con los nodos existentes y adopta
la entrada. Las ramas de error y las listas vacías también pueden enviar HTML.
Cada región de `ui.stream` crea un `div`. En la ficha, la región contiene la
tabla completa y cada fila tiene como clave el ID de la operación. Se pueden
declarar varias regiones hermanas. Anidar una región dentro de otra rama de
streaming no está soportado. La ficha completa está en [detail.view.ts](src/public-demo/detail.view.ts).

La plantilla del documento necesita dos puntos de inserción. El segundo queda
dentro de `body`, después de los elementos que deben estar disponibles con la primera pantalla.

```html
<main id="view"><!--router-view--></main>
<script type="module" async src="/src/demo/entry.client.ts"></script>
<!--router-tail-->
```

Un layout declara el contenedor del hijo con `data-router-outlet`. Un frame
declara `data-router-slot` para su contenido. `Page.screen` permite usar el mismo
constructor de elementos en las vistas de carga, error, frame y página no
encontrada. Los eventos, las suscripciones y el trabajo de navegador se conectan
al montar mediante `on` o `ref`. El servidor puede seguir ejecutando vistas
imperativas cuando la aplicación proporciona un adaptador `dom`.

Cada petición tiene su Store, historial y scope. Una dirección sin ruta devuelve
404 y los parámetros inválidos devuelven 400. Si los datos de un nivel provienen
de un Effect exclusivo del cliente, el servidor entrega la pantalla de carga.
Cuando el loader es una query que puede enviarse, el servidor carga la primera
pantalla y transmite sus entradas con el codec de la query. Una falla declarada
viaja tipada. Para un defecto solo viaja un marcador y los detalles quedan en el
log del servidor. La opción `status` permite traducir el error de la ruta a un
código HTTP, como el 404 de un proyecto inexistente.

Una dependencia adquirida por petición, por ejemplo una conexión usada por un resource tardío, se
declara en `requestLayer: (request) => layer`. El handler la libera al terminar o cancelar el body,
también cuando el cliente deja de leer. Los servicios del runtime de aplicación pueden proveerse desde
fuera si siguen vivos durante todo el consumo del body. El handler sólo pide lo que necesita leer las rutas
(guards, loaders, resources), no lo que usan sólo sus acciones, ni el store, el historial y el scope que él
mismo construye para cada petición, y lo que pidan las páginas de la app. Si las páginas de `define` son un
Effect, se hacen en el scope de cada petición, después de su `requestLayer`: así una vista captura la misma instancia de un servicio de
la petición (su idioma, por ejemplo) que leen sus queries. Los guards y loaders pueden consultar
`ServerRouter.CurrentRequest` para acceder a las cabeceras. El servidor usa `Cache-Control: private,
no-store` por defecto. La opción `headers(request)` permite declarar otra política para contenido público.

Hasta que el handler entrega la `Response`, interrumpir su Effect cancela la preparación SSR y
libera sus recursos, incluso si el `Request` sigue activo. Una vez entregada una respuesta en
streaming, su body mantiene vivo el scope. El consumidor puede terminar de leerlo o cancelarlo,
y el aborto del `Request` también inicia el cierre.

El streaming tiene dos plazos, como el de TanStack Start. `streamTimeout` (60 segundos por defecto)
cuenta desde la primera pantalla: una entrada tardía que todavía carga entonces no se envía, el
documento termina normalmente y el cliente la carga, sin error. Al doble de ese plazo, el scope de la
petición (con su `requestLayer`) se cierra aunque nadie lea, cancele ni aborte el body, por ejemplo
una respuesta que un middleware descartó.

Al hidratar, el router comprueba el render, la dirección y la sesión, reserva las
queries pendientes y conserva la frescura de las entradas enviadas. Si el
usuario navega mientras llega una respuesta, un fragmento anterior solo puede
dibujarse en la región que todavía pertenece a ese render. Si se corta el
stream, el cliente vuelve a pedir las entradas pendientes.

`npm run dev:ssr` abre la demo de proyectos en `/` y la de mercados en
`/public-demo/`. Para inspeccionar la ficha sin depender de Coinbase, ejecuta
`npm run demo:stream` y abre [la ficha BTC-USD](http://127.0.0.1:4187/public-demo/item/BTC-USD).
Pulsa **Liberar operaciones** antes o después de **Arrancar cliente**.
En ambos órdenes debe aparecer una sola tabla, con una lectura en el servidor.

Para comparar renderers, abre [BTC-USD con Page.template en el servidor y Effect UI en el cliente](http://127.0.0.1:4187/public-demo/item/BTC-USD?renderer=effect-ui).
Pulsa **Liberar operaciones** y espera a que aparezcan las filas antes de **Arrancar cliente**.
El panel compara por identidad la tabla y las filas antes y después del montaje, y muestra cuántas
consultas hizo cada lado. **Repetir prueba** permite invertir el orden. `npm run qa:stream`
comprueba ambos recorridos en Chromium y WebKit con los mismos datos de prueba.

## Schemas primero

Todo dato del router es un `Schema` y su tipo sale de él (`typeof X.Type`), con el mismo nombre para
los dos: las pantallas (`Screen`, `ReadyScreen`, `LayoutScreen`…), `RouterState`, `Origin`, `ActionRun`,
`LinkState`, el `Target` y la `Cause` del Renderer, `NavigationRequest`, los `Motion`, `Storage`,
`NavigationMode`, `SubmitState`… Los errores son `Schema.TaggedError`. Donde el tipo lleva tipos de
la app (los datos de una ruta, el error de una acción), el schema dice `unknown`, que es lo que da
decodificarlo desde fuera, y el tipo es el del schema con esos campos tipados por las rutas. Cada estado
que publica el router pasa su schema (`test/schemas.test.ts`). Lo que no es un schema es lo que no es
dato: funciones, Effects, servicios, Layers, nodos del DOM y los tipos que se calculan de las rutas.

## Qué hay

Las responsabilidades se distribuyen en `src/router`.

- `navigation/`: la historia. Lo único que toca la Navigation API.
- `core/`: qué es una dirección, qué carga, dónde se guardan los datos y cuándo se hace el commit. No
  dibuja nada: llama a un `Renderer` dentro del `handler` de la navegación.
- `web/` monta las páginas y sus layouts en el navegador, gestiona el foco y coordina las transiciones.
- `server/` prepara la respuesta HTTP y envía la primera pantalla y los recursos tardíos.
- `renderer/` define el contrato que conecta ambas plataformas con las vistas.
  La implementación de templates y la reconciliación de sus nodos viven en `renderer/template/`.

El detalle:

- `core/Route.ts`: `Route.define`, con todo lo que una ruta declara (y nada de cómo se ve ni dónde está), y
  `Route.tree`, el mapa que le da a cada ruta su path y su lugar: resuelve los paths efectivos, los
  compara con los params de cada schema, rechaza dos páginas que reclaman las mismas URLs
  (`InvalidTree`) y ordena el matching; da `href`, `link` y `hrefResult` por ruta. Lo usan el router,
  el cliente y el servidor. Una ruta declara:
  - `params` (Schema) y `load`, del que se infieren los datos, el error y los servicios. Todo schema
    que la app le da al router (params, `search`, `input` de una acción, `persist`) se corre como
    Effect y admite encoders asíncronos sin requisitos de servicios. Usa `yield* app.link(ruta, …)`
    para esperar la codificación de params y search. Las vistas pueden usar `props.href(ruta, …)` para codecs
    síncronos, o `app.hrefResult(ruta, …)` para manejar `HrefEncoderError`. Para una query con un encoder
    asíncrono, `yield* route.cacheKeyEffect({ params, url })` y `yield* Q.keyOfEffect(args)` obtienen
    la clave que utiliza el Store. `route.cacheKeyResult({ params, url })` da la misma clave como
    `Result`, para código que no es un Effect y no quiere un throw.
  - `search`: la consulta de la URL, tipada con un `Schema.Struct` de codecs desde texto
    (`page: Schema.FiniteFromString`, `q: Schema.optional(Schema.String)`), como `validateSearch` de
    TanStack Router. Se decodifica el primer valor de cada nombre (los nombres que el schema no tiene se
    ignoran), y el loader, `key`, `tags`, `resources`, las acciones y las vistas reciben `search` ya
    decodificado. `app.href(ruta, params, { search })` lo codifica (`app.href(catalog, { search: { q } })` en una
    ruta sin params); sin `search` solo compila si todos sus campos son opcionales. Una consulta que el
    schema rechaza es `InvalidSearch`, tipado, y se dibuja como `InvalidRouteParams`: en la vista `error`
    de la ruta, sin cargar nada. Un cambio solo de la consulta navega como cualquier otro, y carga si
    cambia la clave (sin `key`, la clave incluye la consulta).
  - La dirección no es de la ruta sino del mapa (`Route.tree`): `href`, `link` y `hrefResult` del árbol,
    de la app o de `props`, a partir de valores ya tipados. Como los tipos
    no pueden descartar todo (un schema con un check en su lado codificado, un param que codifica a `""` o
    `.`), construirla puede fallar con `HrefError` (`InvalidRouteParams | InvalidSearch | HrefEncoderError | RouteNotMounted`): `link` lo da en el
    canal E de un Effect, `hrefResult` como `Result`, y `href`, que una vista llama al dibujar y es
    síncrono, lanza ese mismo error: es el único `throw` del router.
  - `resources`: datos no críticos que no retienen el commit, cada uno `Route.query(Q, args)`:
    arrancan en cuanto están los datos de su ruta (al lado de un layout más lento, no después) y
    llegan solos, cada uno con su
    estado (`Loading`, `Ready`, `Failed`) y en el cache, así que Atrás los encuentra cargados.
  - `search`: la query de la dirección, con Schema. Es también donde vive el estado propio de una
    página (qué secciones están abiertas en la ficha: `?open=notes,members`): se comparte en un enlace,
    la lee el servidor, y Atrás, Adelante y F5 la encuentran. Una navegación que solo cambia la query
    de la misma ruta, datos y layouts actualiza la pantalla en el sitio (`onUpdate` recibe `search`),
    sin redibujar, sin mover el foco ni el scroll, y con `navigate(href, { history: "replace" })` sin
    sumar entradas al historial. (Antes había `visit`, estado en la entrada del historial; se quitó.)
  - `commit`: `when-ready` (la URL espera al loader) o `immediate` (la URL cambia al instante y se ve
    el estado `loading` de su vista).
  - `freshness`: `staleTime` (por defecto) o `http`. Con `http`, el loader pasa la respuesta a
    `respond(response)` y la frescura sale de sus headers (`Cache-Control: max-age`,
    `stale-while-revalidate`, `no-cache`, `no-store`, `must-revalidate`, y `Age`). Cuando el router
    revalida, el loader recibe `cache: "no-cache"` para su `fetch`: el navegador pregunta al servidor
    con el ETag (304 si nada cambió) en vez de contestar con su copia vieja. Sin headers, vale
    `staleTime`. No hace falta nada especial en el servidor: son headers estándar. `Cache-Control` se lee con la gramática de RFC 9111: `delta-seconds` son solo dígitos (`1e3` no es una edad), una coma dentro de comillas es parte del valor, una directiva mal formada se salta y de dos con el mismo nombre vale la primera.
  - `onLoadError`: `origin` (el error se muestra en el enlace y no se navega) o `destination`.
  - `children`: rutas que se dibujan dentro de esta, que pasa a ser su layout. Su vista `ready` tiene un
    elemento con `data-router-outlet` donde va la hija. Los loaders del layout y de la hija corren en
    paralelo. Entre dos hijas del mismo layout, el layout no se desmonta: conserva su DOM y su estado
    local, recibe `onUpdate` si su dato cambia y `onPage` para saber qué hija está en pantalla. La
    view transition mueve solo el outlet. Un error de la hija se dibuja dentro del layout; uno del
    layout, en su propio nivel.
  - `actions`: lo que la página envía. Un `<form method="post">` con un botón `name="intent"` y el
    nombre de la acción como `value`: el router lo ve en el evento `navigate`, cancela la navegación y
    corre la acción (la URL y el historial no se mueven; varias pueden correr a la vez). Cada acción
    tiene `input` (Schema de los campos; sin él, `run` recibe los campos como vinieron, strings por nombre, y no puede declarar otra cosa), `optimistic` (cómo se ve el dato mientras se guarda, en toda
    pantalla con esa clave; si falla se deshace solo ese cambio), `run` (el Effect, con error tipado que
    llega a la vista por `actionState`) e `invalidates` (claves o `tags` que quedaron viejas: se recargan
    antes de dibujarse). Desde código, `router.act(ruta, "nombre", href, campos)` corre una acción tipada por
    la ruta y su nombre: devuelve lo que da su `run` y falla con su error (en `start`, `app.act`). Un `intent` lo declara una sola ruta de cada rama: un formulario no nombra ruta, y el estado de una acción se cuenta por dirección e intent, así que un layout y una ruta bajo él con el mismo `intent` no arrancan (`InvalidRoutes`, al construir el router); dos páginas hermanas sí pueden repetirlo. Al terminar, lo que está en pantalla se recarga detrás como red de seguridad. Una acción interrumpida no es un error: su cambio optimista se deshace y deja de estar pendiente, como si no se hubiera enviado.
  - El origen de cada acción: el router toma el `sourceElement` del evento `navigate` (el botón que
    envió el formulario, el botón predeterminado si fue con Enter, o el propio `<form>` si se envió con
    `form.requestSubmit()` sin botón) y lo guarda sin interpretarlo. `state.runs` tiene la última
    ejecución de cada origen, con su `id` y su error tipado por la acción: dos botones con el mismo
    `intent` tienen estados independientes. Si se pulsa dos veces el mismo botón, la segunda ejecución
    toma su lugar y el final de la primera ya no cambia el estado visible (gana la última). El optimista
    y su rollback siguen yendo por el cache, así que todo lo que muestra ese dato se actualiza. Sin código
    de la app, el elemento que envió recibe `aria-busy="true"` y `data-router-action="pending"` mientras
    corre, `data-router-action="failed"` si falla, y nada al terminar bien. Una vista escucha a un
    elemento con `submitState(el, listener)`: recibe una unión etiquetada (`Idle`, `Pending` con el
    `input` enviado, o `Failed` con su `message` y un `retry` que reenvía con `form.requestSubmit(el)`,
    `resubmit`), que se lee con `SubmitStatus.match`. `actionState` da la misma sin `retry`
    (`ActionStatus`) y `linkState` da `LinkStatus` (`Idle`, `Loading` o `Failed` con su `message`). Desde código: `router.actionOf(state, el)`, `router.actionState(el)` (Effect),
    `router.onAction(el, listener)`, y en `start`, `app.actionState(el)` y `app.onAction(el, listener)`.
    `state.actions` (y `actionState(intent)` en una vista) dan, por página e intent, la última ejecución de
    cualquier origen: sirven para «algo de este intent está en curso», nunca para lo que muestra un botón,
    porque con dos botones del mismo intent hablaría por los dos. Para eso, `submitState(botón)`. Las
    ejecuciones ya terminadas se descartan cuando se dibuja otra pantalla.
  - `tags`: nombres a los que responde el dato además de su clave (la lista del catálogo: `projects`).
- `core/Ids.ts`: los ids del router, cada uno definido una sola vez y usado por todos los esquemas y
  firmas que lo llevan. `RouteId` es el nombre que la app le da a la ruta (sin brand: el router tipado
  por sus rutas lee el literal de cada una). `ScreenId`, `NavigationId` (el `id` de `origin`) y `RunId`
  (el `id` de una ejecución de acción) son contadores del router, números con brand: el compilador no
  deja pasar uno donde va otro, y al ejecutar siguen siendo números.
- `core/Router.ts`: el router. Decide cada navegación, carga a través del `Store`, y publica su estado en
  un `SubscriptionRef`: la pantalla, y `origin`, la navegación en curso vista desde donde empezó, con su
  fase (`pending` mientras carga y la URL no se mueve, `committing` mientras se dibuja, `failed` si el
  error se queda en el origen; vuelve a `null` al asentarse, y otra navegación la reemplaza).
- `core/Renderer.ts`: lo que el núcleo le pide a quien dibuja. `prepare` (opcional) se prepara para
  dibujar una pantalla antes del commit, en paralelo con sus datos (la web carga ahí los módulos de las
  vistas lazy). `show`, que el
  router llama en el `handler` de la navegación con la pantalla que deja, la que llega y lo que inició
  la navegación; termina cuando la pantalla nueva está en el documento. Por defecto publica al instante
  (tests, un servidor).
- `core/Store.ts`: el store de datos, un servicio aparte del router. Una carga por clave a
  la vez, compartida y que sigue aunque quien la pidió deje de esperar. Cada escritura, expiración o
  invalidación avanza un reloj: una carga solo escribe si nada tocó su clave o sus tags desde que empezó,
  así que una respuesta tardía nunca pisa una más nueva. Detrás de la memoria, `Persistence` de Effect
  sobre el `KeyValueStore` que elige la Layer (`Store.layerMemory`, o en web `WebStore.layerSessionStorage` y
  `WebStore.layerLocalStorage`) guarda lo que la ruta declara en `persist`, con los plazos de su respuesta. Cada
  clave lleva una versión (un token por escritura, distinto entre pestañas) para descartar fotos viejas
  del historial. La memoria comprueba cada cinco minutos qué entradas llevan cinco minutos sin uso.
  Conserva las visibles y las que tienen cargas, escrituras o parches pendientes. Las claves son por entidad (la opción `key` de la ruta), así que dos rutas que muestran
  lo mismo comparten el valor. `set` y `update` toman una `CacheKey<A>`, que dice qué valor guarda:
  la de una ruta es `route.cacheKey({ params, url })` o `yield* route.cacheKeyEffect({ params, url })`
  con encoders asíncronos (en su vista, `props.dataKey`), y
  `Store.key<A>(nombre)` hace una para lo demás. Un string suelto no compila, y una escritura que no
  cumple el schema con que se lee la clave (el `persist` de la ruta) se rechaza como defecto
  (`InvalidCacheWrite`) sin escribir nada.
- `web/Page.ts`: la página de una ruta, `{ views, transitions }`, con sus vistas por estado:
  `ready` (con los datos del loader), `loading`, `error` (con el error tipado de la ruta) y `frame`, su
  marco, que se dibuja solo con los params alrededor del estado que toque y se queda mientras el estado
  cambia; su elemento `data-router-slot` recibe el estado. `transitions.enter` y `exit` son un `Motion`
  (`web/Motion.ts`), un tipo de View Transition y su CSS. Una vista que pide un campo que el loader no
  devuelve no compila (`ViewProps` es invariante en sus datos, sus parámetros, su consulta, y sus resources: tampoco compila una vista que pide un resource que la ruta no declara), escrita en
  línea en `define` o aparte con `Page.View<typeof ruta, "ready">`. `Page.lazy` marca una vista que se carga
  aparte.
- `web/Definition.ts`: `WebRouter.define`, la app: su mapa (`Route.tree`), sus enlaces (`app.href`), el record de páginas por id (`PagesOf`, una por ruta
  del árbol y ninguna de otra, comprobado en tipos y, al montar, recorriendo el árbol: `InvalidPages`) y
  la tabla de vistas que arma cada montaje o petición.
- `web/WebRouter.ts`: `WebRouter.layer`, `WebRouter.platform` y `start`, descritos arriba.
- `web/View.ts`: la tabla de vistas por id que leen el outlet y las transiciones, con las vistas lazy
  (`Views.make` la arma a mano, en `web/advanced`).
- `web/Dom.ts`: el servicio `Dom`, el documento en el que dibuja la web y la base de sus direcciones. Es
  lo único que cambia entre un navegador, la petición de un servidor y un test, y por eso el outlet y las
  transiciones lo piden como dependencia (`R`) en vez de leer el ámbito global: la plataforma de la app
  (o `WebRouter.platform`) lo decide una vez, y `ServerRouter` provee el de cada petición.
- `web/OutletPlan.ts`: lo que el outlet decide antes de tocar el documento, como funciones de valores:
  qué layouts se quedan (`keptLayouts`), si la página se conserva o se monta (`plan`), qué vista dibuja
  cada tipo de pantalla (`pageOf`, con `Screen.match`, exhaustivo), qué pasa con el frame (`frameOf`) y
  cuándo se avisa a una vista (`told`: solo si su dato, sus resources o su query son otro valor, la misma
  regla para una página y para un layout). Se prueba sin montar nada (`test/outlet-plan.test.ts`).
- `web/Outlet.ts`: hace lo que el plan dice. Es el único sitio que monta una vista, termina sus listeners
  o le avisa algo, y layouts, frame y página se montan por el mismo camino: si una vista lanza mientras
  se dibuja, lo que alcanzó a suscribir termina ahí. Una pantalla nueva reemplaza la anterior; la misma
  pantalla actualizada (un resource que llega, una revalidación, un cambio solo de su query) llama a `onUpdate`
  sin redibujar, y un cambio que no es de su contenido (una acción que corre, un enlace que carga) no la llama.
- `web/Marks.ts`: marca el elemento que inició la navegación con `data-navigation` (`pending` pasados
  100 ms, `committing`, `failed`) y el que envió una acción con `aria-busy` y `data-router-action`, para
  que el CSS lo anime, sin código en la vista.
- `web/Transitions.ts`: el `Renderer` de la web. Dibuja cada cambio dentro de una View Transition, con
  los `Motion` de las rutas, y mueve el foco. Una pieza del enlace marcada
  `data-router-flight="nombre"` viaja hasta el elemento de la pantalla nueva con ese
  `view-transition-name` (en la demo, el arte del proyecto del catálogo a su ficha).
- `navigation/Navigation.ts`: el servicio de la historia que pide el core, sin nada del navegador.
  Sus Layers están aparte:
  - `navigation/Browser.ts`: la Navigation API. `layerBrowser` da la historia y `BrowserNavigation`,
    con el modo en que confirma:
    - `native`: `intercept({ precommitHandler })`. La URL no se mueve hasta que el loader termina.
    - `emulated`: para un navegador sin `precommitHandler`. Cancela el evento `navigate`, carga, y
      vuelve a navegar con una marca en `info`, que se intercepta y se confirma al instante.
  - `navigation/Memory.ts`: entradas en un array, para los tests y el servidor.
- `src/demo/`: la demo, ordenada como recomendamos ordenar una app: una carpeta por feature, con sus
  rutas, sus queries y sus vistas al lado. Es una recomendación, no una convención: el router recibe
  valores importados y no lee carpetas.
  ```
  src/demo/
  ├── app/                   la app: corre en el navegador y en el servidor
  │   ├── app.ts             WebRouter.define: el mapa de URLs, qué layout envuelve cada página, y las pantallas
  │   ├── pages.ts           la página de cada ruta, por su id
  │   ├── projects/          una feature: domain.ts (schemas y errores), queries.ts (ProjectById…),
  │   │                      routes.ts (el layout y sus hijas) y una vista por archivo (*.view.ts)
  │   ├── catalog/  activity/  inbox/
  │   ├── api.ts             el contrato del API que leen las queries y las rutas (ProjectApi)
  │   ├── session.ts         quién tiene la sesión, que sigue el router
  │   ├── services.ts        los servicios del navegador (ClientServices): el API y la sesión, ninguna query
  │   ├── services.server.ts los de cada petición (servicesForRequest) y su status HTTP
  │   ├── screens.ts         no encontrada, error, cargando
  │   └── ui/dom.ts          piezas de presentación que comparten las vistas
  ├── entry.client.ts        monta la app (WebRouter.layer) sobre la plataforma del navegador
  ├── entry.server.ts        una Request a una Response (ServerRouter.handler): corre igual en un Worker
  ├── style.css
  └── playground/            lo que no es la app
      ├── panel.ts           el panel de controles de la demo
      ├── api.fake.ts        el API de la demo sobre su backend, con los escenarios del panel
      ├── ssr.ts             el servidor de Node de npm run dev:ssr, con Vite en middlewareMode
      └── backend/           la API falsa, servida por Vite: projects.ts y activity.ts (Cache-Control y ETag)
  ```
  Las vistas importan sus rutas (para `Page.View<typeof ruta>` y `props.href(ruta, …)`); las rutas nunca
  importan vistas, ni sus paths: los da `app.ts`. Un bundle que parta de un `routes.ts` no trae vistas, ni `router/web`, ni el playground (lo
  comprueba `test/routes-graph.test.ts`); `app.ts` es el único que junta las dos.
- `src/demo/playground/backend/`: la API falsa de la demo, servida por Vite (lectura, favorito, título). Decodifica el cuerpo de cada cambio con su schema y responde 400 a lo que no lo cumple (JSON inválido, `null`, un título que no es texto). Del otro lado, `src/demo/playground/api.fake.ts` decodifica cada respuesta con el suyo (`Project`, la lista de `ProjectCard`, `Activity`) y mira el status: lo que no se puede tener es un error tipado en `E` (`ProjectFailure`, `CatalogUnavailable`, `ChangeRefused`, `ActivityUnavailable`), nunca un defecto.
