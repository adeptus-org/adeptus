# Órbita

Consola de seis satélites para probar Adeptus, Adeptus UI y DevTools desde una aplicación que consume sus paquetes públicos. Las órbitas, las señales y las estaciones son simuladas. Los documentos HTML, las peticiones HTTP, la conexión SSE y el WebSocket viajan por la red local. No requiere claves ni servicios externos.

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
| Regiones | [5180](http://localhost:5180/regiones?example=nested) | [5181](http://localhost:5181/regiones?example=nested) |
| Caché HTTP | [5180](http://localhost:5180/cache) | [5181](http://localhost:5181/cache) |

Cada proceso tiene su propia bitácora en memoria. Para probar colaboración, abre dos pestañas **del mismo puerto**. Las notas son visibles para todas las consolas de esa instancia. Se conservan las últimas 16 ediciones hasta reiniciar el servidor. Usa datos de prueba.

## Recorrido de pruebas

1. **Identidad en el Monitor.** Destaca Terra con la estrella, ordena por señal, mueve el globo y elige otro satélite. Vuelve con Atrás. La estrella debe seguir a Terra y el lienzo debe conservar la cámara. En DevTools activa **Pick** sobre el nombre de Terra. Busca `SatelliteRow`, la clave `terra` y `Local state`. En Timeline selecciona `Screen` para comparar las claves de página. Cambiar de satélite produce `reused`. Salir a Streaming produce `route-changed` y desmonta las instancias del Monitor, aunque ambas rutas lean la misma consulta. Cambia la métrica y el interruptor de trayectorias. Se conservan al navegar entre satélites. Sal a Operaciones y regresa al Monitor para ver los valores iniciales de una instancia nueva.
2. **Invalidación selectiva.** Pulsa actualizar en Próximos pases. La acción invalida los pases del satélite seleccionado. En Timeline selecciona la lectura de `passes` y abre **Isolate chain**. Busca la acción, la invalidación y el `dom-patch` de esa lectura. Quita el filtro, pulsa actualizar otra vez y comprueba que la segunda acción inicie otra cadena y la telemetría siga avanzando. La misión tiene vigencia de dos minutos y los pases de cada satélite, de 30 segundos.
3. **Sincronización.** En Operaciones inicia una edición distinta en dos pestañas. Guarda en A. B debe ver la nueva nota sin perder el texto que está escribiendo. Al guardar en B se debe detectar el conflicto. Carga la versión vigente para resolverlo. Pausa WebSocket en B, edita en A y reanuda B para comprobar que recupera la revisión actual.
4. **Reconexión SSE.** Pulsa Simular corte y observa el contador de muestras recuperadas. Pausa más de 12 segundos para superar la ventana de recuperación. El servidor retransmite hasta 12 muestras y el cliente contabiliza los huecos. La gráfica de 60 muestras se reconstruye con el generador local cuando falta historia. Esos puntos reconstruidos no cuentan como recibidos.
5. **Streaming y cancelación.** Entra directamente en Frecuencia rápida y compara el documento con una navegación interna. Cambia de Red lenta a Fallo parcial mientras queda una lectura pendiente. Solo Temperatura debe fallar. Restablece los sensores y comprueba que no aparezca un resultado tardío de la navegación anterior. Nueva ejecución cambia la clave de cada recurso. Para volver a consultar la misma clave, visita otra sección y regresa con Atrás.
6. **Caché HTTP.** Selecciona No-cache y pulsa Comparar ×2. En Timeline filtra por `originStatus=304`. La segunda lectura debería mostrar `Fetch 200`, `Origin 304` y `Body reused` en el grupo HTTP. Después prueba el proxy con Stale-if-error y un fallo de origen. La [guía de caché](src/cache/README.md) detalla los experimentos y los límites de la observación.

## Cómo comparar la entrega de un recurso

Abre una URL en 5180 o pulsa **Recargar con SSR** después de cambiar de escenario. Los enlaces de la página y **Nueva ejecución** navegan en cliente. En 5181 todo arranca en cliente. El panel indica el modo observado. Compara la fila de Frecuencia en estos cinco documentos. Puedes inspeccionar cada política en la vista y en [la declaración de recursos](src/timing/resources.ts). Omitir el tercer argumento de `Route.query` equivale a pasar `{ delivery: "auto" }`.

| Escenario | Frecuencia | Qué observar al abrir con SSR |
| --- | --- | --- |
| [Frecuencia rápida](http://localhost:5180/streaming?mode=reverse) | `no-store` y `delivery: "auto"` | Termina primero en el servidor. La señal de omisión libera la lectura del cliente sin esperar al resto del HTML. |
| [Entrega única](http://localhost:5180/streaming?mode=once) | `no-store` y `delivery: "hydrate-no-store"` | Parche SSR y una lectura. Visita otra pantalla y vuelve con Atrás para ver una lectura nueva. |
| [Solo cliente](http://localhost:5180/streaming?mode=client) | `no-store` y `delivery: "client"` | Una sola petición del navegador. No hay barra SSR, reserva ni parche de Frecuencia. |
| [Con caché](http://localhost:5180/streaming?mode=cacheable) | `max-age=8, must-revalidate` | El parche llega primero. Si sigue vigente al hidratar, basta una lectura. |
| [Vigencia cero](http://localhost:5180/streaming?mode=zero) | `max-age=0, must-revalidate` | Llega el parche. El cliente vuelve a pedir el recurso vencido. |

El [código del escenario](src/timing/delays.ts) fija las mismas latencias de 1650, 940 y 260 ms en los cinco casos. [Aleatoria](http://localhost:5180/streaming?mode=random&run=3) varía las latencias con la semilla `run`. La misma URL reproduce las latencias programadas. Ningún escenario ordena los resultados. [La vista](src/streaming.ts) declara las tres regiones en la misma posición.

En **Secuencia de entrega** abre **Cómo se mide**. SSR usa su propio reloj desde el inicio del render. El navegador mide peticiones, parches, fin del HTML y primer dato o error en el DOM desde el inicio de la navegación. El panel alinea los dos orígenes de forma aproximada. Las marcas de DOM no miden pintura. El registro SSR guarda hasta 128 informes por proceso durante dos minutos. Solo contiene nombres de sensores, intervalos y desenlaces. La consulta auxiliar `/lab-api/trace/:id` queda fuera del recuento. La vista usa las últimas 32 peticiones de sensores observadas en la pestaña, filtradas por ejecución y tiempo.

## Cómo probar la composición de ui.stream

En **Probar regiones**, el [banco de pruebas](src/regions/index.ts) llama al renderer público con estados controlados. Abre cada fase para ver el HTML o el motivo de rechazo. El parche tardío ejecuta el escritor de la región con el primer recurso listo. El código mostrado se lee de los archivos de la prueba. La sección inferior usa sensores reales del laboratorio, con sus propias claves. Cambiar la latencia o pulsar **Nueva ejecución** cambia la clave. Cambiar de plantilla puede reutilizar resultados vigentes.

- [Anidadas](http://localhost:5180/regiones?example=nested) compara una región en la rama `ready` con [Hermanas](http://localhost:5180/regiones?example=siblings). Alterna qué sensor termina primero.
- [Componente con estado](http://localhost:5180/regiones?example=owned) intenta crear la región dentro del componente. [Región proyectada](http://localhost:5180/regiones?example=projected) recibe la región creada por la página. Pulsa **Nueva ejecución** y después **Incrementar** antes de que llegue Temperatura.
- [Revelado conjunto](http://localhost:5180/regiones?example=grouped) usa CSS sobre dos regiones. Prueba **Fallo térmico** y verifica que se muestran el dato válido y el error.

Para que la navegación siga funcionando, los dos casos rechazados solo se ejecutan en el banco de pruebas. Su panel en vivo identifica la alternativa válida que se monta.

## Tres niveles de caché

- **Consultas de Adeptus.** [Las consultas](src/data.ts) usan `Cache.memory`. Inclinación dura 60 s. Temperatura obtiene ocho segundos de vigencia de la respuesta y espera al revalidar. La política de Frecuencia cambia con el escenario. Los tiempos visibles en cada tarjeta miden el trabajo simulado del sensor. En las respuestas de consultas el router comunica la vigencia a través de `x-router-lifetime`. El encabezado HTTP exterior puede ser `private, no-cache` aunque la consulta esté fresca.
- **Navegador.** La pantalla de caché usa Fetch contra endpoints HTTP propios. Permite cambiar los seis modos de `Request.cache`, las versiones, el idioma y los fallos. Mantén habilitada la caché del navegador para las pruebas de reutilización.
- **Proxy local.** Usa `http-cache-semantics` con siete opciones de solicitud. Se aísla cada experimento con un identificador y se mantienen hasta 128 experimentos por proceso. El [catálogo](src/cache/catalog.ts) ofrece 15 escenarios entre ambas superficies. Incluye caducidad explícita y heurística, ETag, Last-Modified, Vary, respuestas privadas, públicas y vencidas. El proxy es un modelo local, con limitaciones frente a una CDN y a extensiones específicas de proveedores.

## Pruebas repetibles

Los guiones de navegador necesitan Chromium y WebKit de Playwright. Se ejecutan desde la raíz. La suite de navegación abre servidores aislados para no escribir en tu bitácora.

```sh
npm test --workspace @adeptus-example/orbit
npm run qa:orbit
npm run test:streaming --workspace @adeptus-example/orbit
npm run test:render --workspace @adeptus-example/orbit
npm run test:mcp --workspace @adeptus-example/orbit
npm run build --workspace @adeptus-example/orbit
npm run test:preview --workspace @adeptus-example/orbit
```

- `qa:orbit` incluye [navegación y sincronización](test/browser.mjs), [caché en perfiles temporales](test/cache.browser.mjs) y [comparación SSR y CSR](test/render.mjs). Usa los puertos 5481, 5488 y 5486 si están libres. El comparador también se puede ejecutar por separado con `test:render`. Las aserciones verifican el contenido y las solicitudes. Los milisegundos se imprimen como diagnóstico.
- `qa:orbit` también incluye `test:streaming`. [La comparación de entregas](test/streaming.browser.mjs) contrasta SSR, el HTML recibido, el DOM, la red, el panel y MCP en Chromium. Incluye hidratación retrasada. [La prueba de regiones](test/regions.browser.mjs) comprueba los rechazos, el contador y el grupo en Chromium y WebKit. Los servidores aislados usan 5491 y 5493 si están libres.
- [La prueba MCP](test/mcp.mjs) necesita el servidor de desarrollo con SSR en marcha. Admite `ORBIT_URL` si cambiaste el puerto. Abre su propia pestaña de Chromium, consulta `/__adeptus/mcp` y compara el journal con los mensajes observados en la red. Pausa SSE 14 segundos, simula un corte WebSocket y comprueba también la reconexión automática de EventSource. No guarda los cuerpos de los mensajes. [Cómo leer los grupos de tiempo real](HALLAZGOS.md#2-actividad-sse-y-websocket-en-la-traza).
- `test:preview` requiere el build local. Prueba la navegación, el streaming y los dos transportes en ambos motores con DevTools desactivado.

Consulta los [hallazgos para el framework y DevTools](HALLAZGOS.md) antes de cambiar el comportamiento de los ejemplos.
