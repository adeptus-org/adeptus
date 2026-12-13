# Lo que reveló Órbita

Las pruebas ejercitan las APIs públicas. Los puntos 1 y 2 incluyen cambios verificados en el framework, DevTools y Órbita. Los demás conservan su estado de investigación.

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

**Impacto medio, resuelto en el ejemplo.** Inicialmente seleccionar Terra cambiaba la clave del loader principal. Se perdían la cámara y las estrellas aunque cada fila tuviera una clave estable. [Arrivals.ts, líneas 274–287](../../packages/adeptus/src/core/router/navigation/Arrivals.ts#L274) comprueba también la identidad de la página antes de reutilizar `screenId`. Una clave de fila solo tiene sentido dentro de su árbol montado.

[El Monitor](src/routes.ts#L8) mantiene la consulta de la flota estable y cambia el recurso de pases según el satélite. [La prueba de navegación](test/browser.mjs) verifica que el mismo canvas sigue conectado y la estrella sigue a Terra al reordenar y seleccionar. Esta decisión permite reiniciar el estado al salir de la pantalla.

**Propuesta.** Mostrar en el inspector el motivo de cambio de `screenId`, la clave anterior y la nueva con el mismo tratamiento de privacidad que el resto de la traza. Mantener el aislamiento de layouts y guards.

## 4. El alcance de controles imperativos requiere trabajo manual

**Impacto medio.** [Los controles](src/controls.ts) se crean en un servicio de layout, aunque solo se usan en el Monitor. [TreeTypes.ts, líneas 128–132](../../packages/adeptus/src/core/route/TreeTypes.ts#L128) restringe `provides` a los layouts. En cambio, mantener los transportes vivos al navegar sí justifica el alcance de `OrbitLive`. [El mapa](src/map.ts#L13) usa un WeakMap para asociar una instancia imperativa al canvas entre montaje, actualización y liberación.

**Propuesta.** Probar en la capa de vista un recurso por instancia que entregue el valor adquirido al commit y libere su scope al desmontar. Medirlo primero con varios mapas y controles independientes. Evitar un contrato específico de un SDK en el router.

## 5. Un 200 en la aplicación puede ocultar un 304 en el origen

**Impacto medio para diagnóstico.** En [Caché HTTP](src/cache/README.md) la prueba con No-cache vio en ambos motores una validación con 304 y un cuerpo utilizable con 200. El ejemplo consulta por separado el último estado observado en el origen. También distingue las políticas del proxy y la vigencia de las consultas, que [QueryResponse.ts](../../packages/adeptus/src/server/http/QueryResponse.ts#L25) transporta por separado de la política HTTP exterior.

**Propuesta.** Separar en DevTools el origen de los datos de la consulta, el estado visible a Fetch y el estado observado por el servidor. Mostrar el último solo cuando haya evidencia explícita. Conservar la distinción entre una respuesta reutilizada y una solicitud que no pudimos observar.

## 6. Desactivar explícitamente la hidratación en CSR produce una alerta falsa

**Impacto medio, evitado en el ejemplo.** En el servidor CSR con `hydrate: false`, MCP mostró `HydrationDecided` con `adopted: false` y `reason: "no-payload"`. El botón de DevTools marcó un fallo aunque Misión y Pases terminaron correctamente. Para reproducirlo basta con pasar `hydrate: false` en [entry.client.ts](src/entry.client.ts#L9) y abrir el Monitor en 5181. Al omitir la opción, el indicador queda limpio. [El comparador](test/render.mjs) comprueba el indicador en ambos modos.

[WebRouter.ts, línea 255](../../packages/adeptus/src/web/WebRouter.ts#L255) comprueba si se proporcionó la opción al registrar la decisión. El valor explícito `false` también satisface ese criterio. [Rows.ts, línea 129](../../packages/adeptus-devtools/src/Rows.ts#L129) marca toda decisión negativa como fallo y [Shell.ts, línea 562](../../packages/adeptus-devtools/src/ui/Shell.ts#L562) suma esas filas al indicador.

**Propuesta.** Usar la misma condición de activación al buscar el payload y al registrar la decisión. Probar por separado opción omitida, `false`, `true` sin payload y `true` con identidad de sesión incompatible. Conservar los diagnósticos de rechazo cuando sí se solicitó hidratación.
