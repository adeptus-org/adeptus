# effect-router

Un router sobre la Navigation API y Effect, rehecho a partir de la primera iteración de Codex
(el primer commit) según la revisión.

## Cómo correrlo

```sh
npm install
npm run dev        # la demo en http://localhost:5173
npm run check      # tipos (tsc) y tests unitarios (vitest), incluidos los de las revisiones (test/review, test/review-a9f6224); lo que una revisión mostró que compilaba sin deber es ahí un test negativo de tipos (`@ts-expect-error`)
npm run e2e        # la demo en Chromium y WebKit, en los dos modos de commit
npm run review     # las pruebas de navegador de la revisión adversarial (scripts/review)
```

`npm run e2e` usa los navegadores de Playwright: `npx playwright install chromium webkit` la primera vez.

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
    que la app le da al router (params, `input` de una acción, `visit`, `persist`) se corre como
    Effect, así que puede ser asíncrono; ninguno puede pedir servicios (no compila). La excepción es
    codificar params para `route.href`, que es síncrono porque lo llama una vista: un `encode` de params
    tiene que serlo.
  - `resources`: datos no críticos que arrancan después del commit y llegan solos, cada uno con su
    estado (`Loading`, `Ready`, `Failed`) y en el cache, así que Atrás los encuentra cargados.
  - `visit`: el estado de la visita, con Schema, en el state de la entrada de la Navigation API.
    Se codifica al escribirlo (`router.setVisit`) y se decodifica al leerlo; si ya no cumple el
    schema, se descarta.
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
    antes de dibujarse). Al terminar, lo que está en pantalla se recarga detrás como red de seguridad. Una acción interrumpida no es un error: su cambio optimista se deshace y deja de estar pendiente, como si no se hubiera enviado.
  - `tags`: nombres a los que responde el dato además de su clave (la lista del catálogo: `projects`).
- `core/Router.ts`: el router. Decide cada navegación, carga a través del `Store`, y publica su estado en
  un `SubscriptionRef`: la pantalla, y `origin`, la navegación en curso vista desde donde empezó, con su
  fase (`pending` mientras carga y la URL no se mueve, `committing` mientras se dibuja, `failed` si el
  error se queda en el origen; vuelve a `null` al asentarse, y otra navegación la reemplaza).
- `core/Renderer.ts`: lo que el núcleo le pide a quien dibuja. Una sola operación, `show`, que el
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
- `web/View.ts`: `Views.make`, la tabla de vistas por id de ruta, tipada por cada ruta y exhaustiva
  (falta una ruta o sobra una, no compila). Cada ruta tiene un `view` con sus estados: `ready` (con los
  datos del loader), `loading`, `error` (con el error tipado de la ruta) y `layout`, su marco, que se
  dibuja solo con los params alrededor del estado que toque y se queda mientras el estado cambia; su
  elemento `data-router-slot` recibe el estado. `enter` y `exit` son un `Motion`
  (`web/Motion.ts`), un tipo de View Transition y su CSS. Una vista que pide un campo que el loader no
  devuelve no compila (`ViewProps` es invariante en sus datos, sus parámetros y su visita).
- `web/Outlet.ts`: monta la vista de cada ruta. Una pantalla nueva reemplaza la anterior; la misma
  pantalla actualizada (un resource que llega, una revalidación, la visita escrita) llama a `onUpdate`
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
- `src/demo/routes.ts`: las rutas de la demo. `src/demo/web.ts`: cómo se dibuja cada una, con las
  vistas de `src/demo/views.ts`.
- `server/projects.ts`: la API de proyectos de la demo, servida por Vite (lectura, favorito, título). Decodifica el cuerpo de cada cambio con su schema y responde 400 a lo que no lo cumple (JSON inválido, `null`, un título que no es texto). Del otro lado, `src/demo/api.ts` decodifica cada respuesta con el suyo (`Project`, la lista de `ProjectCard`, `Activity`) y mira el status: lo que no se puede tener es un error tipado en `E` (`ProjectFailure`, `CatalogUnavailable`, `ChangeRefused`, `ActivityUnavailable`), nunca un defecto.
- `src/main.ts`: la demo, con un panel que dice qué modo de commit está activo y deja forzar
  uno (se guarda en `localStorage` y recarga).
