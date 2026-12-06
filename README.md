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
npm run review     # las pruebas de navegador de la revisión adversarial (scripts/review)
```

`npm run e2e` usa los navegadores de Playwright: `npx playwright install chromium webkit` la primera vez.

## Cómo se usa

Tres archivos. Las rutas no tocan el DOM (un servidor puede importarlas), las páginas dicen cómo se
ve cada una, y `main.ts` lo arranca.

```ts
// routes.ts: qué es cada dirección y qué carga
import { Route } from "effect-router"            // aquí: src/router
export const project = Route.define("/projects/:id", {
  id: "project",                                  // estable: las pantallas y las páginas se buscan por id
  params: Schema.Struct({ id: ProjectId }),
  key: ({ params }) => `project:${params.id}`,
  load: ({ params }) => Effect.flatMap(ProjectApi, (api) => api.find(params.id)),
  staleTime: "20 seconds",
})
export const routes = [catalog, projectLayout, activity]
```

```ts
// pages.ts: cómo se ve cada ruta, por estado; las props salen de la ruta
import { Motion, Page } from "effect-router/web"  // aquí: src/router/web
export const pages = [
  Page.of(project, {
    views: { frame: projectFrame, ready: projectView, loading: projectSkeleton, error: projectError },
    transitions: { enter: Motion.slideIn({ from: "end" }), exit: Motion.slideOut({ to: "end" }) },
  }),
  Page.of(activity, {
    views: {
      ready: Page.lazy(() => import("./activity.page").then((m) => m.activityView)),
      loading: activitySkeleton,
    },
  }),
  // …una por cada ruta del árbol, hijas y nietas incluidas: si falta una, no compila
]
```

Con Effect, el router es una `Layer` con scope: al construirse monta el outlet y escucha las
navegaciones; al cerrarse el scope lo desmonta y para sus listeners y fibras. Necesita los servicios
de los loaders, y falla tipado en `E`: `NavigationUnsupported` (el navegador no tiene la Navigation API),
`InvalidPages` (las páginas no son una por ruta, o dos rutas del árbol comparten un id) o `RootNotFound`.

```ts
// main.ts, con Effect
import { WebRouter } from "effect-router/web"

const AppLive = WebRouter.layer({ routes, pages, root: "#view", storage: "session", navigationMode: "auto" }).pipe(
  Layer.provide(ProjectApiLive),
)

const program = Effect.gen(function*() {
  const router = yield* WebRouter.typed(routes)       // tipado por las rutas; muere con RoutesMismatch si no son con las que se construyó
  yield* router.navigate(project.href({ id }))        // Effect<Committed | DocumentLoad, NavigationAborted | OriginError<…>>
})

Effect.runFork(program.pipe(
  Effect.provide(AppLive),
  Effect.scoped,
  Effect.catchTag("NavigationUnsupported", (error) => /* dibuja otra cosa */ Effect.void),
))
```

Sin Effect, `start` es esa misma Layer construida en un scope propio, con Promises:

```ts
// main.ts, con Promises
import { start } from "effect-router/web"

const app = await start({ routes, pages, root: "#view", provide: ProjectApiLive })  // rechaza con el error de arranque
await app.navigate(project.href({ id }))   // resuelve con Committed | DocumentLoad, rechaza con el error tipado
await app.back(); await app.forward(); await app.reload()
app.subscribe((state) => …); app.snapshot(); app.mode; app.router   // el servicio de Effect
await app.dispose()                        // cierra el scope: lo que estaba en curso y lo que se pida después rechaza con AppDisposed
```

Las opciones de los dos: `storage` (`session` por defecto, `local`, `memory`), `navigationMode` (`auto`
por defecto, `native`, `emulated`), y las vistas de la app, con defaults incluidos: `notFound`,
`errorView`, `loadingView`, más `onScreen`, `pendingAfter` y `focus`. `navigation` reemplaza el
historial del navegador (por ejemplo `Navigation.layerMemory(url)` en un test). Lo que la Layer cose
(`Navigation`, `Store`, `Renderer`, `Outlet`, `Transitions`, `Views`) sigue disponible en
`src/router/advanced` y `src/router/web/advanced`, y `Router.make` sigue sirviendo para tests en memoria.

### Vistas lazy

Cualquier vista de `views` puede ser `Page.lazy(() => import(…))`. En una navegación `when-ready`, al
reconocer la ruta, el router carga en paralelo los datos y los módulos de la página y de sus layouts
(`Renderer.prepare`); el commit espera ambos. Si el loader va bien pero el módulo falla, pasa lo mismo
que con un error en origen: la URL y la pantalla siguen donde estaban, el historial no crece y el enlace
muestra `ViewUnavailable` con su reintento; al reintentar, los datos aún frescos salen del store y se
crea una sola entrada. Atrás, una recarga y un commit `immediate` no pueden esperar: se dibujan con la
`loadingView` o la `errorView` de la app (con reintento) mientras el módulo no está. Un módulo cargado se
guarda; uno que falló se pide otra vez en el siguiente intento.

### Datos de una query (`Route.query`)

Una ruta puede leer sus datos de una query de `effect/ui` en vez de un loader propio. El router los lee
directamente del cache de la query (`Query.layer()`, que trae `WebRouter.layer`), sin copiarlos a su
`Store`: la frescura, el fetch compartido y la invalidación son de la query, y no hay dos políticas para
el mismo dato. Por eso la ruta no escribe `key`, `staleTime` ni `tags` (no compila si los escribe).
La ruta declara `query` en lugar de `load`: una función del contexto (params y search tipados por la ruta)
que solo describe qué entrada lee (`Route.query` arma el par query + args, sin ejecutar nada). El router
la consulta antes de cargar, para armar la clave, compartir el fetch y saber en el servidor qué puede
pintar. Los args se comprueban con el `args` de la query: un param mal escrito o un arg que no encaja no
compilan.

```ts
// queries.ts
export class ProjectById extends Query.Service<ProjectById>()("demo/ProjectById", {
  args: { id: ProjectId }, success: Project, error: ProjectFailure, staleTime: "20 seconds",
}) {
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => ({ id }) => api.find(id)))
}

// routes.ts: antes
load: ({ params }) => Effect.flatMap(ProjectApi, (api) => api.find(params.id)),
key: ({ params }) => `project:${params.id}`,
staleTime: "20 seconds",
persist: { data: Project, resources: { … } },

// routes.ts: ahora (detalle, editor y layout piden la misma entrada: un solo fetch)
query: ({ params }) => Route.query(ProjectById, { id: params.id }),   // params tipado por la ruta, args por la query
persist: { resources: { … } },                    // los datos se guardan con el schema de la query

// main.ts: la app da la Layer de la query; el cache lo pone el router
WebRouter.layer({ … }).pipe(Layer.provide(ProjectById.layer), Layer.provide(ProjectApiLive))
```

El router sigue siendo dueño de lo suyo: pending y error por enlace, `onLoadError` origin/destination,
reintento, scroll, resources, commit `when-ready`/`immediate` y precommit. Lee con `get` (que
devuelve lo fresco o hace el fetch, compartido) y, mientras la pantalla muestra la entrada, la sigue con
`changes`: una invalidación (`ProjectById.invalidate({ id })`, desde cualquier parte) o un fetch nuevo
llegan a la página y a sus layouts en el sitio, sin redibujarlos. Una entrada vista y vigilada que se
pone vieja se vuelve a pedir sola; una invalidada y no vigilada se pide antes de dibujarse (el caso de
Codex: leer 1, salir, cambiar a 2 e invalidar, volver: se ve 2).

**Optimistas.** Las acciones no cambian: `optimistic: ({ data, input }) => …`. Sobre una ruta con query, el
router convierte ese cambio en el descriptor de la query (`ProjectById.patch(args, f)`) y lo aplica con
`Query.applyPatches`, la función que usa el cache de la query. Lo que no se pudo usar es lo que haría
que el cache mismo lo mostrara: en la API pública un parche solo vive dentro de la ejecución de un
`Command` (un componente de effect/ui), `get` y `changes` devuelven siempre el valor del servidor, y
`.set` solo existe para los `writes` de un `Command`. Sin componente, el router guarda la capa
optimista él mismo, encima del valor que tenía la entrada al empezar el primer cambio: mientras una
acción corre, una respuesta del servidor (que podría traer ya el cambio) no se dibuja, para no contarlo
dos veces; al terminar bien, el cambio se queda hasta que el servidor responde después de él (la
acción invalida la entrada, y el refetch es esa respuesta); si falla o se interrumpe, se quita solo
ese cambio. En vez de `.set`, la confirmación es ese refetch: un pedido más, a cambio de no tocar
APIs internas del cache. Si effect/ui expusiera un `beginRun` público (hoy está en `Query.internals`),
el router podría delegarle todo esto.

**F5 y Atrás.** Se queda el snapshot en la entrada del historial, no `QueryPersistence`. El snapshot es
de esa entrada, viaja con ella (Atrás a un documento nuevo, F5) y lleva la versión de su clave:
una acción sobre la entrada le da una versión nueva (`Store.touch`), y un snapshot anterior a esa
mutación se descarta al leerse. `QueryPersistence` guarda por query y argumentos en un
`KeyValueStore` compartido por pestañas, sin saber de entradas ni de mutaciones hechas por el router:
pintaría en una entrada vieja un valor posterior, o en otra pestaña uno anterior a su cambio, y la
regla de descartar se perdería. El snapshot se pinta mientras el cache de la query no tiene la
entrada (`source: "persisted"`), y la pantalla, que la vigila, la pide detrás. Un cache que ya la
tiene (hidratado desde el servidor) gana. Consecuencia: otra pestaña ya no encuentra el proyecto en
`localStorage` (sí las notas y los miembros, que siguen en el `Store`).

### Primera pantalla en el servidor

`ServerRouter.handler({ routes, pages, template, dom })` (en `src/router/server`) es
`(request: Request) => Effect<Response>`, sin nada de Node: podría correr en un Worker. Por petición
crea su historia en memoria en la URL pedida, un `Store` y un cache de query vacíos y un renderer que
dibuja al instante; espera `router.firstScreen` (la primera pantalla asentada, con el código de sus
vistas lazy), y si es `Ready` y sus datos son todos de queries la dibuja con las mismas vistas del
cliente sobre el DOM del servidor que le da la app (`dom: (html) => parseHTML(html)`, linkedom en la
demo). Debajo deja un `<script type="application/json" id="router-state">` con la pantalla y el cache
de la query deshidratado (el `~query` de effect/ui), escapado como `HtmlServer.serializeState`. Una
pantalla con datos que no son de una query, o cuyas vistas no corren en el servidor, sale sin dibujar
y la pinta el cliente. Status: `NotFound` 404, `Invalid` 400, `Failed` 500, `Ready` 200, o el que diga
`status` (la demo da 404 a un proyecto que no existe). Los resources arrancan en el cliente.

En el cliente, `WebRouter.layer({ hydrate: true })` lee ese script; si es de esta dirección, hidrata
el cache de la query como respuesta de red y la primera pantalla sale `Ready` al construirse la Layer,
reemplazando el HTML del servidor, sin loading y sin red. La API pública de effect/ui no tiene forma
de mover un cache de query del servidor al cliente fuera de su árbol de componentes: eso, y solo eso,
pasa por `Query.internals` (`dehydrate`, `hydrate`, `closeWindow`), en `core/QueryHydration.ts`.

Lo provisional (linkedom, lo que usamos de `Query.internals`, los optimistas sin `Command`) está en
[NOTES.md](NOTES.md), con lo que haría falta para cambiarlo.

`npm run dev:ssr` corre `server.ts`: Vite en `middlewareMode`, que convierte cada petición en un
`Request` estándar y carga `src/entry-server.ts` con `ssrLoadModule`.

Pendiente: streaming, middleware y `provide` por ruta, redirects desde un loader, acciones tipadas en
las vistas, los datos de rutas que no son de una query en el payload (hoy esas pantallas las pinta el
cliente), dibujar en el servidor las pantallas de error, y un `beginRun` público en effect/ui para los
optimistas. linkedom no refleja algunas propiedades como atributos (`form.method`): el HTML del
servidor es para verse, el cliente lo reemplaza al arrancar.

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

Tres capas, cada una en su carpeta de `src/router`:

- `navigation/`: la historia. Lo único que toca la Navigation API.
- `core/`: qué es una dirección, qué carga, dónde se guardan los datos y cuándo se hace el commit. No
  dibuja nada: llama a un `Renderer` dentro del `handler` de la navegación.
- `web/`: el renderer del documento, con su propia entrada (`src/router/web`). Otros renderers irían
  al lado.

El detalle:

- `core/Route.ts`: `Route.define`, con todo lo que una ruta declara (y nada de cómo se ve):
  - `params` (Schema) y `load`, del que se infieren los datos, el error y los servicios. Todo schema
    que la app le da al router (params, `search`, `input` de una acción, `persist`) se corre como
    Effect, así que puede ser asíncrono; ninguno puede pedir servicios (no compila). La excepción es
    codificar params para `route.href`, que es síncrono porque lo llama una vista: un `encode` de params
    tiene que serlo.
  - `search`: la consulta de la URL, tipada con un `Schema.Struct` de codecs desde texto
    (`page: Schema.FiniteFromString`, `q: Schema.optional(Schema.String)`), como `validateSearch` de
    TanStack Router. Se decodifica el primer valor de cada nombre (los nombres que el schema no tiene se
    ignoran), y el loader, `key`, `tags`, `resources`, las acciones y las vistas reciben `search` ya
    decodificado. `route.href(params, { search })` lo codifica (`catalog.href({ search: { q } })` en una
    ruta sin params); sin `search` solo compila si todos sus campos son opcionales. Una consulta que el
    schema rechaza es `InvalidSearch`, tipado, y se dibuja como `InvalidRouteParams`: en la vista `error`
    de la ruta, sin cargar nada. Un cambio solo de la consulta navega como cualquier otro, y carga si
    cambia la clave (sin `key`, la clave incluye la consulta).
  - `href`, `link` y `hrefResult`: la dirección de la ruta a partir de valores ya tipados. Como los tipos
    no pueden descartar todo (un schema con un check en su lado codificado, un param que codifica a `""` o
    `.`), construirla puede fallar con `HrefError` (`InvalidRouteParams | InvalidSearch`): `link` lo da en el
    canal E de un Effect, `hrefResult` como `Result`, y `href`, que una vista llama al dibujar y es
    síncrono, lanza ese mismo error: es el único `throw` del router.
  - `resources`: datos no críticos que arrancan después del commit y llegan solos, cada uno con su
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
    la ruta y su nombre: devuelve lo que da su `run` y falla con su error (en `start`, `app.act`). Al terminar, lo que está en pantalla se recarga detrás como red de seguridad. Una acción interrumpida no es un error: su cambio optimista se deshace y deja de estar pendiente, como si no se hubiera enviado.
  - El origen de cada acción: el router toma el `sourceElement` del evento `navigate` (el botón que
    envió el formulario, el botón predeterminado si fue con Enter, o el propio `<form>` si se envió con
    `form.requestSubmit()` sin botón) y lo guarda sin interpretarlo. `state.runs` tiene la última
    ejecución de cada origen, con su `id` y su error tipado por la acción: dos botones con el mismo
    `intent` tienen estados independientes. Si se pulsa dos veces el mismo botón, la segunda ejecución
    toma su lugar y el final de la primera ya no cambia el estado visible (gana la última). El optimista
    y su rollback siguen yendo por el cache, así que todo lo que muestra ese dato se actualiza. Sin código
    de la app, el elemento que envió recibe `aria-busy="true"` y `data-router-action="pending"` mientras
    corre, `data-router-action="failed"` si falla, y nada al terminar bien. Una vista escucha a un
    elemento con `submitState(el, listener)`, cuyo `retry` reenvía con `form.requestSubmit(el)`
    (`resubmit`). Desde código: `router.actionOf(state, el)`, `router.actionState(el)` (Effect),
    `router.onAction(el, listener)`, y en `start`, `app.actionState(el)` y `app.onAction(el, listener)`.
    `state.actions` (y `actionState(intent)` en una vista) dan, por página e intent, la última ejecución de
    cualquier origen: sirven para «algo de este intent está en curso», nunca para lo que muestra un botón,
    porque con dos botones del mismo intent hablaría por los dos. Para eso, `submitState(botón)`. Las
    ejecuciones ya terminadas se descartan cuando se dibuja otra pantalla.
  - `tags`: nombres a los que responde el dato además de su clave (la lista del catálogo: `projects`).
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
  sobre el `KeyValueStore` que elige la Layer (`layerMemory`, `layerSessionStorage`,
  `layerLocalStorage`) guarda lo que la ruta declara en `persist`, con los plazos de su respuesta. Cada
  clave lleva una versión (un token por escritura, distinto entre pestañas) para descartar fotos viejas
  del historial. Las claves son por entidad (la opción `key` de la ruta), así que dos rutas que muestran
  lo mismo comparten el valor. `set` y `update` toman una `CacheKey<A>`, que dice qué valor guarda:
  la de una ruta es `route.cacheKey({ params, url })` (y en su vista, `props.dataKey`), y
  `Store.key<A>(nombre)` hace una para lo demás. Un string suelto no compila, y una escritura que no
  cumple el schema con que se lee la clave (el `persist` de la ruta) se rechaza como defecto
  (`InvalidCacheWrite`) sin escribir nada.
- `web/Page.ts`: `Page.of(ruta, { views, transitions })`, la página de una ruta, con sus vistas por estado:
  `ready` (con los datos del loader), `loading`, `error` (con el error tipado de la ruta) y `frame`, su
  marco, que se dibuja solo con los params alrededor del estado que toque y se queda mientras el estado
  cambia; su elemento `data-router-slot` recibe el estado. `transitions.enter` y `exit` son un `Motion`
  (`web/Motion.ts`), un tipo de View Transition y su CSS. Una vista que pide un campo que el loader no
  devuelve no compila (`ViewProps` es invariante en sus datos, sus parámetros, su consulta, y sus resources: tampoco compila una vista que pide un resource que la ruta no declara), escrita en
  línea o aparte con `Page.View<typeof ruta, "ready">`. La cobertura (una página por ruta del árbol, ninguna
  de otra) se comprueba en tipos y, al construir el router, recorriendo el árbol: `InvalidPages`.
- `web/WebRouter.ts`: `WebRouter.layer` y `start`, descritos arriba.
- `web/View.ts`: la tabla de vistas por id que leen el outlet y las transiciones, con las vistas lazy
  (`Views.make` la arma a mano, en `web/advanced`).
- `web/Outlet.ts`: monta la vista de cada ruta. Una pantalla nueva reemplaza la anterior; la misma
  pantalla actualizada (un resource que llega, una revalidación, un cambio solo de su query) llama a `onUpdate`
  sin redibujar. Marca el elemento que inició la navegación con `data-navigation` (`pending` pasados
  100 ms, `committing`, `failed`) para que el CSS lo anime, sin código en la vista.
- `web/Transitions.ts`: el `Renderer` de la web. Dibuja cada cambio dentro de una View Transition, con
  los `Motion` de las rutas, y mueve el foco. Una pieza del enlace marcada
  `data-router-flight="nombre"` viaja hasta el elemento de la pantalla nueva con ese
  `view-transition-name` (en la demo, el arte del proyecto del catálogo a su ficha).
- `navigation/Navigation.ts`: el servicio que habla con el navegador, con tres Layers:
  - `native`: `intercept({ precommitHandler })`. La URL no se mueve hasta que el loader termina.
  - `emulated`: para un navegador sin `precommitHandler`. Cancela el evento `navigate`, carga, y vuelve
    a navegar con una marca en `info`, que se intercepta y se confirma al instante.
  - `memory`: entradas en un array, para los tests.
- `src/demo/routes.ts`: las rutas de la demo, que solo importan el contrato de `ProjectApi`
  (`src/demo/api.ts`); su implementación falsa está en `src/demo/api.fake.ts`, así que un bundle que
  parta de las rutas no la trae, ni a `router/web`. `src/demo/pages.ts`: cómo se dibuja cada una, con las
  vistas de `src/demo/views.ts`.
- `server/projects.ts`: la API de proyectos de la demo, servida por Vite (lectura, favorito, título). Decodifica el cuerpo de cada cambio con su schema y responde 400 a lo que no lo cumple (JSON inválido, `null`, un título que no es texto). Del otro lado, `src/demo/api.ts` decodifica cada respuesta con el suyo (`Project`, la lista de `ProjectCard`, `Activity`) y mira el status: lo que no se puede tener es un error tipado en `E` (`ProjectFailure`, `CatalogUnavailable`, `ChangeRefused`, `ActivityUnavailable`), nunca un defecto.
- `src/main.ts`: la demo, sobre `WebRouter.layer` y en Effect, con un panel que dice qué modo de commit está activo y deja forzar
  uno (se guarda en `localStorage` y recarga).
