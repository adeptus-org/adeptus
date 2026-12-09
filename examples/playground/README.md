# Playground

Aplicación de proyectos que consume `effect-router`. Incluye una API de desarrollo para probar carga, acciones, sesiones, caché y navegación. El cliente y el servidor utilizan las mismas rutas y vistas.

Ejecuta los comandos desde este directorio después de instalar el workspace y compilar el paquete del framework.

| Comando | Uso |
| --- | --- |
| `npm run dev` | Abrir el playground con Vite+ y la API local. |
| `npm run dev:ssr` | Servir la primera pantalla desde Node y probar la hidratación. El puerto predeterminado es 5174. |
| `npm run build` | Compilar el cliente y la entrada SSR en `dist`. |
| `npm test` | Comprobar las rutas y las integraciones del proyecto. |
| `npm run e2e` | Ejecutar los recorridos del navegador y SSR con Playwright. |

Puedes abrir directamente [el proyecto Atlas](http://localhost:5174/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d) con el servidor SSR en marcha.
