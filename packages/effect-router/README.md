# Effect Router

Un framework de rutas para aplicaciones Effect con navegación en el navegador, renderizado en el servidor e hidratación de datos de ruta. La aplicación y el router comparten la misma instalación de Effect.

## Importar el framework

```ts
import { Effect } from "effect"
import { Route, Router } from "effect-router"
import { Page, WebRouter } from "effect-router/web"

const home = Route.define({ id: "home", load: () => Effect.succeed("Inicio") })
const tree = Route.tree([{ path: "/", route: home }])
class AppRouter extends Router.Service<AppRouter>()("app/Router", tree) {}

export const app = WebRouter.define({
  router: AppRouter,
  pages: {
    home: { views: { ready: Page.template(home, (page, { el }) => el("h1", {}, page.data)) } },
  },
})
```

| Entrada | Qué ofrece |
| --- | --- |
| `effect-router` | Rutas, queries, esquema de sesión y router tipado |
| `effect-router/web` | Páginas, montaje, hidratación y transiciones |
| `effect-router/web/advanced` | Outlet, vistas y servicios para componer un adaptador web |
| `effect-router/server` | Handler HTTP de SSR, documento y payload |
| `effect-router/advanced` | Store, frescura HTTP y servicios del router |
| `effect-router/navigation` | Implementaciones de navegación en memoria y en el navegador |
| `effect-router/renderer` | Contrato para implementar otro renderer |
| `effect-router/renderer/template` | Plantillas y renderer de plantillas |
| `effect-router/vite` | Integración de desarrollo con Vite para servir rutas SSR |

## Distribuir

Desde este directorio, `npm run build` ejecuta `vp pack` y genera los módulos ESM y sus declaraciones TypeScript en `dist/`. `npm pack` crea el archivo instalable. En otra aplicación puedes ejecutar `npm install effect@^4.2.0 /ruta/al/effect-router-0.1.0.tgz` y usar los imports del ejemplo anterior. La integración de desarrollo `effect-router/vite` requiere Vite 8.
