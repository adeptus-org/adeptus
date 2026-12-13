# Órbita

Consola de seis satélites para probar Effect Router, Effect Router UI y DevTools desde una aplicación que consume sus paquetes públicos. Las órbitas, las señales y las estaciones son simuladas. Los documentos HTML, las peticiones HTTP, la conexión SSE y el WebSocket viajan por la red local. No requiere claves ni servicios externos.

## Arranque

Desde la raíz del monorepo, con las dependencias instaladas, ejecuta cada comando en una terminal distinta si quieres comparar ambos modos.

```sh
npm run dev:orbit
npm run dev:orbit:csr
```

| Página | SSR e hidratación | Arranque en cliente |
| --- | --- | --- |
| Monitor | [5180](http://localhost:5180/) | [5181](http://localhost:5181/) |
| Operaciones | [5180](http://localhost:5180/operaciones) | [5181](http://localhost:5181/operaciones) |
| Streaming | [5180](http://localhost:5180/streaming?mode=reverse) | [5181](http://localhost:5181/streaming?mode=reverse) |
| Caché HTTP | [5180](http://localhost:5180/cache) | [5181](http://localhost:5181/cache) |

Cada proceso tiene su propia bitácora en memoria. Para probar colaboración, abre dos pestañas **del mismo puerto**. Las notas son visibles para todas las consolas de esa instancia. Se conservan las últimas 16 ediciones hasta reiniciar el servidor. Usa datos de prueba.

## Recorrido de pruebas

1. **Identidad en el Monitor.** Destaca Terra con la estrella, ordena por señal, mueve el globo y elige otro satélite. Vuelve con Atrás. La estrella debe seguir a Terra y el lienzo debe conservar la cámara. En DevTools activa **Pick** sobre el nombre de Terra. Busca `SatelliteRow`, la clave `terra` y `Local state`. Salir de la pantalla sí desmonta esas instancias. Cambia la métrica y el interruptor de trayectorias para probar los controles de Effect Router UI.
2. **Invalidación selectiva.** Pulsa actualizar en Próximos pases. La acción invalida los pases del satélite seleccionado. En Timeline comprueba la lectura de `passes` y revisa si la telemetría sigue avanzando. La misión tiene vigencia de dos minutos y los pases de cada satélite, de 30 segundos.
3. **Sincronización.** En Operaciones inicia una edición distinta en dos pestañas. Guarda en A. B debe ver la nueva nota sin perder el texto que está escribiendo. Al guardar en B se debe detectar el conflicto. Carga la versión vigente para resolverlo. Pausa WebSocket en B, edita en A y reanuda B para comprobar que recupera la revisión actual.
4. **Reconexión SSE.** Pulsa Simular corte y observa el contador de muestras recuperadas. Pausa más de 12 segundos para superar la ventana de recuperación. El servidor retransmite hasta 12 muestras y el cliente contabiliza los huecos. La gráfica de 60 muestras se reconstruye con el generador local cuando falta historia. Esos puntos reconstruidos no cuentan como recibidos.
5. **Streaming y cancelación.** Entra directamente en Orden inverso y compara el documento con una navegación interna. Cambia de Red lenta a Fallo parcial mientras queda una lectura pendiente. Solo Temperatura debe fallar. Restablece los sensores y comprueba que no aparezca un resultado tardío de la navegación anterior. Nueva ejecución cambia la clave de cada recurso. Para volver a consultar la misma clave, visita otra sección y regresa con Atrás.
6. **Caché HTTP.** Selecciona No-cache y pulsa Comparar ×2. Busca una revalidación con 304 en origen y 200 en el cliente. Después prueba el proxy con Stale-if-error y un fallo de origen. La [guía de caché](src/cache/README.md) detalla los experimentos y los límites de la observación.

## Tres niveles de caché

- **Consultas de Effect Router.** [Las consultas](src/data.ts) usan `Cache.memory`. Inclinación dura 60 s. Temperatura obtiene ocho segundos de vigencia de la respuesta y espera al revalidar. Frecuencia devuelve `no-store`. Los tiempos visibles en cada tarjeta miden el trabajo simulado del sensor. En las respuestas de consultas el router comunica la vigencia a través de `x-router-lifetime`. El encabezado HTTP exterior puede ser `private, no-cache` aunque la consulta esté fresca.
- **Navegador.** La pantalla de caché usa Fetch contra endpoints HTTP propios. Permite cambiar los seis modos de `Request.cache`, las versiones, el idioma y los fallos. Mantén habilitada la caché del navegador para las pruebas de reutilización.
- **Proxy local.** Usa `http-cache-semantics` con siete opciones de solicitud. Se aísla cada experimento con un identificador y se mantienen hasta 128 experimentos por proceso. El [catálogo](src/cache/catalog.ts) ofrece 15 escenarios entre ambas superficies. Incluye caducidad explícita y heurística, ETag, Last-Modified, Vary, respuestas privadas, públicas y vencidas. El proxy es un modelo local, con limitaciones frente a una CDN y a extensiones específicas de proveedores.

## Pruebas repetibles

Los guiones de navegador necesitan Chromium y WebKit de Playwright. Se ejecutan desde la raíz. La suite de navegación abre servidores aislados para no escribir en tu bitácora.

```sh
npm test --workspace @effect-router-example/orbit
npm run qa:orbit
npm run test:render --workspace @effect-router-example/orbit
npm run test:mcp --workspace @effect-router-example/orbit
npm run build --workspace @effect-router-example/orbit
npm run test:preview --workspace @effect-router-example/orbit
```

- `qa:orbit` incluye [navegación y sincronización](test/browser.mjs), [caché en perfiles temporales](test/cache.browser.mjs) y [comparación SSR y CSR](test/render.mjs). Usa los puertos 5481, 5488 y 5486 si están libres. El comparador también se puede ejecutar por separado con `test:render`. Las aserciones verifican el contenido y las solicitudes. Los milisegundos se imprimen como diagnóstico.
- [La prueba MCP](test/mcp.mjs) necesita el servidor de desarrollo con SSR en marcha. Admite `ORBIT_URL` si cambiaste el puerto. Abre su propia pestaña de Chromium, consulta `/__effect_router/mcp` y compara el journal con los mensajes observados en la red. No guarda los cuerpos de los mensajes.
- `test:preview` requiere el build local. Prueba la navegación, el streaming y los dos transportes en ambos motores con DevTools desactivado.

Consulta los [hallazgos para el framework y DevTools](HALLAZGOS.md) antes de cambiar el comportamiento de los ejemplos.
