# Lo que reveló Órbita

Las pruebas de Órbita ejercitan las APIs públicas. Cada hallazgo incluye el cambio, las pruebas para reproducirlo y los límites de lo que podemos observar.

## 1. Entrega inicial de recursos diferidos

**Resuelto en el core y DevTools.** Anteriormente, en [Frecuencia rápida](http://localhost:5180/streaming?mode=reverse&run=3) el servidor terminaba de calcular Frecuencia a los 275 ms y descartaba el resultado por `no-store`. El cliente esperaba el fin del documento a los 1732 ms, iniciaba el GET a los 1739 ms y mostraba el dato a los 2013 ms. La traza indicaba `released` y sumaba un fallo aunque la petición terminara bien.

[La comparación](test/streaming.browser.mjs) mantiene las mismas latencias de 1650, 940 y 260 ms en Inclinación, Temperatura y Frecuencia. Verifica el trabajo del servidor, los parches del HTML original, las solicitudes, el DOM, la UI y el journal de DevTools por MCP. [Los recursos](src/timing/resources.ts) deciden si se inicia la lectura en el servidor y cómo se entrega. [La vista](src/streaming.ts) siempre declara las regiones en el mismo orden.

| Frecuencia | Lecturas SSR + HTTP | Trama tardía | Primer DOM |
| --- | --- | --- | ---: |
| [no-store por defecto](http://localhost:5180/streaming?mode=reverse&run=3) | 1 + 1 | Omisión sin dato ni parche | 920 ms |
| [Entrega única](http://localhost:5180/streaming?mode=once&run=3) | 1 + 0 | Parche y dato para esta visita | 271 ms |
| [Solo cliente](http://localhost:5180/streaming?mode=client&run=3) | 0 + 1 | Sin reserva ni parche | 966 ms |
| [8 s de vigencia](http://localhost:5180/streaming?mode=cacheable&run=3) | 1 + 0 | Parche y dato vigente | 306 ms |
| [Vigencia cero](http://localhost:5180/streaming?mode=zero&run=3) | 1 + 1 | Parche y dato vencido al hidratar | 273 ms |

Son muestras locales en Chromium con Vite en desarrollo. Las pruebas verifican resultados y orden relativo. La marca de DOM registra el primer dato observado, sin medir pintura. El tiempo del servidor y el del navegador tienen orígenes diferentes. El arranque de los módulos del cliente afecta al inicio del GET.

### Qué política elegir

- **`Route.query(Spectrum, args)`** equivale a `Route.query(Spectrum, args, { delivery: "auto" })`. Conserva el comportamiento habitual para datos almacenables. Si la respuesta indica `no-store`, [el servidor](../../packages/adeptus/src/server/document/LateRead.ts) envía el motivo sin exponer el valor. [El cliente](../../packages/adeptus/src/core/router/firstscreen/LateReservation.ts) libera solo esa clave. En la muestra, MCP indicó `omitted`, `reason: "no-store"` y `serverMillis: 263`. El navegador comenzó el GET a los 645 ms y terminó de recibir el documento a los 1662 ms. Esta vía conserva el coste de dos lecturas. Cuando Frecuencia es el sensor más lento, como en [Red lenta](http://localhost:5180/streaming?mode=slow), la primera lectura aún prolonga el documento.
- **`Route.query(Spectrum, args, { delivery: "hydrate-no-store" })`** permite que un éxito `no-store` viaje en el documento privado. Todos los campos codificados quedan visibles en el HTML. Cada lector SSR de la clave debe autorizarlo y se conserva la restricción de `Schema.Redacted`. MCP muestra `arrived`, `once: true` y `ResourceReadRecorded(stream, success, storable=false)`. Las [pruebas de consumo](../../packages/adeptus/test/late-once.test.ts) y [remontaje](../../packages/adeptus/test/late-once.web.test.ts) cubren dos lectores, invalidación, una escritura más reciente, sesión, cancelación, historial y un segundo router. Al volver se consulta de nuevo.
- **`Route.query(Spectrum, args, { delivery: "client" })`** deja pendiente la región y omite la lectura SSR. Es útil cuando el dato debe quedar fuera del HTML o se necesita una dependencia del navegador. No requiere el servicio para esta lectura en la capa de servidor. [Las pruebas de servidor](../../packages/adeptus/test/late-policy.test.ts) verifican el documento resultante, los permisos mixtos y los errores de codificación.

### Qué se conserva

Dos lecturas pueden ser correctas. Al retrasar el módulo cliente, tanto Entrega única como Vigencia cero mostraron el dato a los 274 ms. Solo Vigencia cero hizo otro GET, a los 2400 ms, porque `max-age=0, must-revalidate` ya exigía revalidación. Se conserva la [comprobación de vigencia](../../packages/adeptus/src/core/router/resources/Resources.ts) y la posibilidad de invalidar datos.

Con [Aleatoria](http://localhost:5180/streaming?mode=random&run=3) se puede repetir una distribución de latencias. La posición en la vista no determina el orden de entrega.

En DevTools, `get_trace` permite contrastar la reserva con la lectura posterior. `millis` mide la espera del cliente y `serverMillis` mide la lectura SSR. Los intervalos se pueden solapar. Una omisión deliberada por `no-store` es neutral. Los errores de codificación y los cortes sin respuesta siguen visibles. El panel de Órbita aporta marcas independientes de llegada del HTML y del DOM.

### Qué compone hoy ui.stream

[El renderer](../../packages/adeptus/src/renderer/template/Describe.ts#L106) protege el destino de cada parche. La prueba usa [plantillas reales y estados controlados](src/regions/index.ts), más [controles montados en navegador](test/regions.browser.mjs). La ruta activa solo monta alternativas válidas.

- **Anidación.** [Anidadas](src/regions/nested.ts) acepta el primer dibujo en `Loading`. Tanto el escritor tardío como el dibujo con el padre listo devuelven `NestedRegion`, llegue antes o después el segundo recurso. Un parche del padre podría borrar el destino del hijo. Para consultas independientes funcionan [dos hermanas](src/regions/siblings.ts). Si la consulta hija depende de la respuesta del padre, esta prueba no resuelve esa dependencia. Antes de levantar la restricción hacen falta identidad y cancelación del hijo y una prueba que garantice que una respuesta temprana nunca se pierda.
- **Estado local.** [Crear la región en un componente con estado](src/regions/owned.ts) devuelve `RegionInComponent` desde el primer dibujo. [Crear la región en la página y pasarla como slot](src/regions/projected.ts) conserva el contador durante la llegada de datos en Chromium y WebKit. Documentar esta composición antes de ampliar la API. El caso pendiente es que un componente decida por sí mismo cuándo crear o quitar una región.
- **Revelado conjunto.** [El grupo](src/regions/grouped.ts) usa [CSS](src/regions/grouped.css) para ocultar dos hermanas mientras haya alguna pendiente. El navegador ya tiene el primer resultado en el DOM. Al fallar Temperatura se muestran el error y el otro resultado. Queda abierta la comparación con montar y desmontar un fragmento. Conviene medir el trabajo y las suscripciones de los hijos ocultos, la conservación de estado y el coste de volver a montarlos. La entrega atómica o la coherencia entre versiones exigirían otro contrato.

## 2. Actividad SSE y WebSocket en la traza

**Resuelto para adaptadores instrumentados.** Antes del cambio, Chromium observó cuatro mensajes SSE y uno WebSocket en una visita sin que el journal identificara ninguno de los transportes. Ahora el [observador de DevTools](../../packages/adeptus-devtools/src/Transport.ts) emite `TransportRecorded`. El core define el [contrato del evento](../../packages/adeptus/src/core/journal/Event.ts). El navegador conserva sus implementaciones nativas de `EventSource` y `WebSocket`.

### Cómo leer la traza

1. Abre [Operaciones](http://localhost:5180/operaciones) en desarrollo. En Timeline activa `live` y busca `transport=sse` o `transport=websocket`. Cada canal tiene su propia escala. La cabecera suma los mensajes de los intervalos retenidos. El contador de `live` incluye registros de apertura, actividad, saltos y cierre.
2. Navega a Streaming y vuelve. [El montaje de orbit-shell](src/shell.ts) declara ambos canales en una llamada a `Transport.observe`. Comparten el `scopeId` asignado por esa llamada y cada uno tiene un `channelId` propio. La capa de DevTools asigna los identificadores y el scope de Effect cierra los canales al desmontar. El intento cambia al reconectar. Un montaje nuevo recibe identificadores nuevos. La espera entre mensajes queda fuera de la duración de las navegaciones.
3. Pausa SSE unos 14 segundos. Durante la pausa simula un corte WebSocket y luego reanuda SSE. Busca `phase=gap` para ver el rango que falta y `attempt=2` para ver la recuperación. Un salto de secuencia indica muestras ausentes al recibir el siguiente mensaje. El estado de la navegación es independiente.

[El adaptador](src/live/transport.ts) reporta el inicio, la apertura y el cierre de cada intento. [El consumidor](src/live/index.ts) cuenta mensajes aceptados después de aplicar sus cambios, descarta duplicados SSE y declara los saltos que conoce. El observador agrupa la actividad durante un segundo desde el primer mensaje y publica el resto al cerrar. La nota, la URL y las muestras quedan fuera del evento. Los intervalos permiten correlacionar actividad con un montaje, pero no atribuir un parche del DOM a un mensaje específico.

### Evidencia

En una ejecución de [la prueba MCP](test/mcp.mjs), Chromium contó 17 mensajes SSE y 2 WebSocket. `get_trace` registró 17 y 2 mensajes aceptados en 4 y 2 intervalos, respectivamente. De los SSE, 12 se recuperaron por replay y quedaron 2 secuencias ausentes. Los totales varían con el instante de la pausa. La prueba contrasta el rango con los contadores de la UI, admite tramas en vuelo al cerrar y prueba por separado la reconexión automática de EventSource. [Las pruebas de ciclo de vida](../../packages/adeptus-devtools/test/transport-observer.test.ts) cubren ráfagas, temporizadores, desmontaje y dos canales del mismo protocolo.

## 3. Una clave de consulta puede reiniciar los componentes locales

**Resuelto en el core, DevTools y el ejemplo.** Una clave de fila conserva su estado dentro de la pantalla que la montó. Si cambia la clave del loader de la página, el router crea otra pantalla. [El Monitor](src/routes.ts#L10) mantiene la consulta de la flota estable y cambia solo el recurso de pases según el satélite. Así se conservan la cámara y las estrellas al cambiar de satélite.

En Timeline, selecciona la fila `Screen` para comparar las rutas, las claves de página y los identificadores. [La política de identidad](../../packages/adeptus/src/core/router/screen/Identity.ts) distingue qué condición decidió el resultado. Una consulta estable permite conservar el estado cuando cambia la búsqueda y se mantienen la ruta, el path y los layouts compatibles. Un guard de página exige un scope nuevo. La muestra `ScreenIdentityRecorded` se genera al publicar, con `seq: 0`. WebMCP y headless aplican a ambas claves los mismos alias que a los eventos de caché.

| Recorrido de [la prueba MCP](test/mcp.mjs) | Motivo | Efecto observado |
| --- | --- | --- |
| [Terra](http://localhost:5180/?sat=terra) → Aura | `reused` | Sigue conectado el mismo canvas. |
| Monitor → Streaming | `route-changed` | Se desmonta el canvas aunque ambas rutas lean `Mission`. |
| Streaming con fallo → orden inverso | `reused` | La pantalla se mantiene mientras cambian las lecturas de los sensores. |

En el [caso con clave variable](../../packages/adeptus/test/screen-identity.test.ts) cambia la consulta de la página y aparece `key-changed`. La prueba también cubre guards, layouts y el paso de `Loading` a `Ready`.

**Carrera corregida.** [Dos navegaciones solapadas](../../packages/adeptus/test/screen-identity-race.test.ts) podían publicar los IDs `2 → 3 → 2` aunque el trabajo de la pantalla 2 ya se hubiera interrumpido. [El commit](../../packages/adeptus/src/core/router/navigation/Commits.ts) asigna la identidad y vincula los recursos al ganar el turno de render. El historial decide el scroll con el resultado de esa publicación. Una navegación desplazada antes de publicar queda fuera de las muestras de identidad.

## 4. Los controles y el globo pertenecen a cada instancia del Monitor

**Resuelto en el adaptador DOM, el conector de UI y Órbita.** Antes, los controles se creaban en el layout y el mapa usaba un `WeakMap` para asociar cada canvas con su escena. Ahora el layout conserva [OrbitLive](src/routes.ts), que mantiene las conexiones al cambiar de página. La métrica y las trayectorias se inicializan en el estado de [Telemetría](src/telemetry.ts) y [Mapa](src/map.ts). Cada control tiene un ID de DOM estable para SSR e hidratación. El conector activa sus observadores al montar `Root` y los libera al separarlo.

[Page.elementResource](../../packages/adeptus/src/dom/ElementResource.ts) usa el scope de `Page.ref`. El mapa carga la escena al montar el canvas. Si llega otro render durante la carga, `bind` aplica los últimos valores confirmados. `use` permite hacer zoom desde un botón hermano. Una orden enviada antes de que exista la escena o después de retirarla se descarta. El servidor puede producir el HTML sin el servicio de navegador.

[Dos paneles sobre el mismo OrbitLive](test/monitor.web.test.ts) conservan selecciones y escenas independientes. [Las pruebas del adaptador](../../packages/adeptus/test/element-resource.web.test.ts) cubren reordenación con claves, desmontaje durante la adquisición, liberación y SSR. [En Chromium y WebKit](test/browser.mjs), cambiar de satélite conserva el canvas, la métrica y las trayectorias. Salir a Operaciones y volver restaura los controles iniciales y conserva el indicador de conexión del layout.

## 5. Un 200 en la aplicación puede ocultar un 304 en el origen

**Resuelto para respuestas observables.** DevTools muestra por separado cómo respondió la consulta, qué estado recibió Fetch y qué pudo confirmar el origen. `source=network` en el journal indica que se ejecutó el productor de la consulta. El panel lo llama `query producer` porque ese trabajo puede ser local. [El adaptador HTTP](../../packages/adeptus/src/core/inspector/FetchStatus.ts) aporta `fetchStatus` al loader o recurso que hizo una única petición instrumentada. Omite el campo si no hubo respuesta, si el mismo intento hizo varias peticiones o si la petición pertenecía a otra consulta.

El Store asigna un [LoadAttempt](../../packages/adeptus/src/core/store/LoadAttempt.ts) distinto a cada ejecución del productor. Esto permite distinguir consultas anidadas y reintentos de una misma clave, incluso si comparten una señal de cancelación.

En [Caché HTTP](src/cache/README.md), [cada lectura](src/cache/client.ts) pide al servidor el registro de su propio intento. Antes se podía confundir una revalidación tardía con la siguiente lectura. [La evidencia](src/cache/evidence.ts) separa el cuerpo entregado del estado del origen. Si falta el registro, el estado queda en `null`. Solo se afirma que hubo reutilización con un marcador del cuerpo anterior, un 304 correlacionado o la decisión explícita del proxy.

La [prueba en Chromium y WebKit con MCP](test/cache.browser.mjs) confirmó estos resultados con la caché habilitada.

| Caso | Fetch | Origen observado | Cuerpo |
| --- | --- | --- | --- |
| Navegador, no-cache | 200 | 304 | Reutilizado |
| Navegador, public vigente | 200 | Sin observación | Reutilizado |
| Navegador, no-store | 200 | 200 | Nuevo |
| Proxy, stale-if-error con fallo | 200 | 503 | Reutilizado |

En [Streaming con fallo](http://localhost:5180/streaming?mode=fault), la navegación desde el Monitor permite ver el 503 de Temperatura y los 200 de los otros sensores. [La prueba MCP](test/mcp.mjs) verifica también la recuperación y que el cliente no atribuya un estado de Fetch a datos recibidos por el stream SSR. La [vigencia de la consulta](../../packages/adeptus/src/server/http/QueryResponse.ts) sigue siendo independiente del encabezado HTTP exterior.

## 6. Desactivar explícitamente la hidratación en CSR produce una alerta falsa

**Resuelto en el adaptador web.** Al pasar `hydrate: false`, el cliente emitía `HydrationDecided` con `reason: "no-payload"` y DevTools sumaba un fallo. [WebRouter](../../packages/adeptus/src/web/WebRouter.ts#L222) usa ahora la misma decisión para buscar el payload y para registrar la hidratación.

[La matriz de pruebas](../../packages/adeptus/test/router-timing.web.test.ts#L89) cubre la opción omitida y `false`, que omiten la hidratación. Al solicitarla, un payload ausente o de otra sesión sigue produciendo el diagnóstico correspondiente. [Órbita](src/entry.client.ts#L11) pasa el booleano explícitamente. [El comparador](test/render.mjs) verificó en Chromium por MCP que CSR deja el indicador limpio y el journal sin decisiones de hidratación, y que SSR conserva la adopción.
