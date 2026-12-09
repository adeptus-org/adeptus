# Market

Aplicación de mercados construida con el paquete `effect-router`. La lista y las fichas obtienen datos de Coinbase Exchange. La vista en vivo abre su WebSocket al montarse.

El [catálogo público](https://effect-router-market.yo-617.workers.dev/public-demo/) y la [ficha BTC-USD](https://effect-router-market.yo-617.workers.dev/public-demo/item/BTC-USD) se sirven desde Cloudflare Workers. La ficha entrega el resumen por SSR y envía las operaciones en la misma respuesta al completarse la lectura.

La lectura de precios y operaciones usa el servidor de Market. Un clic hace un GET al origen de la aplicación para el precio compuesto y otro para las operaciones tardías. El botón de reintento de operaciones repite solo esta última lectura.

Ejecuta los comandos desde este directorio después de instalar el workspace y compilar el paquete del framework.

| Comando | Uso |
| --- | --- |
| `npm run dev` | Abrir el catálogo en `/public-demo/` con Vite+. |
| `npm run dev:ssr` | Servir el catálogo y las fichas con SSR. El puerto predeterminado es 5176. |
| `npm run build` | Compilar los archivos públicos en `dist/client` y el servidor en `dist/server`. |
| `npm run deploy` | Compilar Market y desplegar el Worker con sus assets. |
| `npm run preview` | Probar el build de producción con SSR, endpoints de lectura y CSP. |
| `npm test` | Comprobar las lecturas y respuestas SSR con datos controlados. |
| `npm run qa` | Verificar interacciones y navegación en Chromium y WebKit. |
| `npm run demo:stream` | Servir una ficha con datos controlados para observar el streaming paso a paso. |
| `npm run qa:stream` | Comprobar el streaming y la hidratación en Chromium y WebKit. |
| `npm run qa:live` | Verificar la integración con Coinbase en la red real. |

Puedes abrir directamente [la ficha BTC-USD](http://localhost:5176/public-demo/item/BTC-USD) con el servidor SSR en marcha.
