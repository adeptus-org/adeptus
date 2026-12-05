# effect-router

Un router sobre la Navigation API y Effect, rehecho a partir de la primera iteración de Codex
(el primer commit) según la revisión.

## Cómo correrlo

```sh
npm install
npm run dev        # la demo en http://localhost:5173
npm run check      # tipos (tsc) y tests unitarios (vitest)
npm run e2e        # la demo en Chromium y WebKit, en los dos modos de commit
```

`npm run e2e` usa los navegadores de Playwright: `npx playwright install chromium webkit` la primera vez.

## Qué hay

- `src/router/Route.ts`: `Route.define` con params tipados por Schema, `href` que solo acepta valores
  decodificados, `onLoadError` tipado sobre el error del loader, `staleTime`. Las rutas estáticas ganan
  a las dinámicas y `/items//1` ya no coincide con `/items/1`.
- `src/router/NavigationBackend.ts`: el servicio que habla con el navegador, con tres Layers:
  - `native`: `intercept({ precommitHandler })`. La URL no se mueve hasta que el loader termina.
  - `emulated`: para un navegador sin `precommitHandler`. Cancela el evento `navigate`, carga, y vuelve
    a navegar con una marca en `info`, que se intercepta y se confirma al instante.
  - `memory`: entradas en un array, para los tests.
- `src/router/Router.ts`: el router. Un fiber por navegación, un cache en memoria por ruta y dirección,
  errores tipados y el estado en un `SubscriptionRef`.
- `src/main.ts` y `src/demo/`: la demo, con un panel que dice qué modo de commit está activo y deja forzar
  uno (se guarda en `localStorage` y recarga).
