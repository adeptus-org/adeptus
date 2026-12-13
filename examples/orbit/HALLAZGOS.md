# Lo que reveló Órbita

Las pruebas ejercitan las APIs públicas. Las siguientes propuestas para el framework y DevTools quedan separadas de la implementación de la aplicación.

## 1. El servidor espera por un recurso que el cliente volverá a pedir

**Impacto alto.** En [Streaming](http://localhost:5180/streaming?mode=normal), Frecuencia tarda 1.820 ms y devuelve `no-store`. En [DocumentResponse.ts, líneas 126–140](../../packages/effect-router/src/server/document/DocumentResponse.ts#L126) primero se espera el resultado y luego se comprueba si se puede enviar. Se omite el parche y el navegador obtiene Frecuencia por HTTP. En Red lenta el retardo configurado para esa misma lectura es 5.100 ms.

[La comparación](test/render.mjs) observa el HTML original, las solicitudes del navegador y las tres tarjetas resueltas. En una ejecución local de Chromium en desarrollo obtuvimos estas cifras. Los tiempos parten del inicio de la navegación. El arranque de Vite, el navegador y la carga de la máquina afectan los valores.

| Modo | Primeros encabezados | Fin del documento | Tres sensores listos | Parches en el documento | Lecturas HTTP del cliente |
| --- | ---: | ---: | ---: | --- | --- |
| SSR | 27 ms | 1.857 ms | 4.177 ms | Inclinación y Temperatura | Frecuencia |
| CSR | 41 ms | 46 ms | 3.414 ms | Ninguno | Misión y los tres sensores |

La primera respuesta SSR permite ver la interfaz antes de que termine el documento. Una sola medición de tiempo total no permite elegir el mejor modo para otras páginas.

**Efecto visible en DevTools.** En la misma URL, MCP mostró hidratación adoptada y la secuencia `LateEntrySettled(released)` para `orbit/spectrum`, seguida por `ResourceReadRecorded(network, success, storable=false)`. El cliente recibió un 200 y el botón de DevTools sumó un fallo. [ShippedReservations.ts, línea 168](../../packages/effect-router/src/core/router/firstscreen/ShippedReservations.ts#L168) libera una reserva que llegó al final del documento sin respuesta. [Rows.ts, línea 44](../../packages/effect-router-devtools/src/Rows.ts#L44) asigna la misma gravedad a todas las liberaciones. Para distinguir un descarte deliberado de un corte real, conviene exponer el motivo y correlacionarlo con el resultado de la lectura posterior. El comparador imprime ambas señales sin ocultar otros errores.

**Propuesta.** Permitir declarar en un recurso diferido que su primera lectura corre en cliente. En ese modo SSR enviaría la región pendiente sin ejecutar su lectura ni retrasar el final del documento. Mantener el comportamiento actual cuando la política solo se conoce al recibir la respuesta. Añadir a la traza SSR un motivo de omisión y la duración de la lectura descartada. Preservar la restricción de almacenamiento y la revalidación de datos vencidos.

## 2. La traza no identifica los eventos de tiempo real

**Impacto alto para diagnóstico.** [La prueba MCP](test/mcp.mjs#L50) cuenta por separado los mensajes de `/orbit/telemetry` y `/orbit/ops` en Chromium. En dos ejecuciones se observaron respectivamente cinco y cuatro mensajes SSE y un mensaje WebSocket en cada una. El journal de esa misma pestaña sí distinguió las lecturas desde streaming, caché y red, el fallo de Temperatura, la política de Frecuencia y los planes del DOM. Ninguna etiqueta de evento identificó explícitamente estos transportes. El número de mensajes depende del tiempo de la prueba.

**Propuesta.** Ofrecer en DevTools un observador opcional para que [el adaptador de transporte](src/live/transport.ts) registre apertura, reconexión, cierre y huecos de secuencia. Agrupar el volumen por intervalo y correlacionarlo con el scope activo. Un span puede medir la conexión o una reconexión. Por sí solo, un fiber que espera datos no explica qué mensaje externo produjo una escritura. Conviene que el adaptador señale esa causa sin guardar el contenido de la nota ni instrumentar globalmente el navegador.

## 3. Una clave de consulta puede reiniciar los componentes locales

**Impacto medio, resuelto en el ejemplo.** Inicialmente seleccionar Terra cambiaba la clave del loader principal. Se perdían la cámara y las estrellas aunque cada fila tuviera una clave estable. [Arrivals.ts, líneas 274–287](../../packages/effect-router/src/core/router/navigation/Arrivals.ts#L274) comprueba también la identidad de la página antes de reutilizar `screenId`. Una clave de fila solo tiene sentido dentro de su árbol montado.

[El Monitor](src/routes.ts#L8) mantiene la consulta de la flota estable y cambia el recurso de pases según el satélite. [La prueba de navegación](test/browser.mjs) verifica que el mismo canvas sigue conectado y la estrella sigue a Terra al reordenar y seleccionar. Esta decisión permite reiniciar el estado al salir de la pantalla.

**Propuesta.** Mostrar en el inspector el motivo de cambio de `screenId`, la clave anterior y la nueva con el mismo tratamiento de privacidad que el resto de la traza. Mantener el aislamiento de layouts y guards.

## 4. El alcance de controles imperativos requiere trabajo manual

**Impacto medio.** [Los controles](src/controls.ts) se crean en un servicio de layout, aunque solo se usan en el Monitor. [TreeTypes.ts, líneas 128–132](../../packages/effect-router/src/core/route/TreeTypes.ts#L128) restringe `provides` a los layouts. En cambio, mantener los transportes vivos al navegar sí justifica el alcance de `OrbitLive`. [El mapa](src/map.ts#L13) usa un WeakMap para asociar una instancia imperativa al canvas entre montaje, actualización y liberación.

**Propuesta.** Probar en la capa de vista un recurso por instancia que entregue el valor adquirido al commit y libere su scope al desmontar. Medirlo primero con varios mapas y controles independientes. Evitar un contrato específico de un SDK en el router.

## 5. Un 200 en la aplicación puede ocultar un 304 en el origen

**Impacto medio para diagnóstico.** En [Caché HTTP](src/cache/README.md) la prueba con No-cache vio en ambos motores una validación con 304 y un cuerpo utilizable con 200. El ejemplo consulta por separado el último estado observado en el origen. También distingue las políticas del proxy y la vigencia de las consultas, que [QueryResponse.ts](../../packages/effect-router/src/server/http/QueryResponse.ts#L25) transporta por separado de la política HTTP exterior.

**Propuesta.** Separar en DevTools el origen de los datos de la consulta, el estado visible a Fetch y el estado observado por el servidor. Mostrar el último solo cuando haya evidencia explícita. Conservar la distinción entre una respuesta reutilizada y una solicitud que no pudimos observar.

## 6. Desactivar explícitamente la hidratación en CSR produce una alerta falsa

**Impacto medio, evitado en el ejemplo.** En el servidor CSR con `hydrate: false`, MCP mostró `HydrationDecided` con `adopted: false` y `reason: "no-payload"`. El botón de DevTools marcó un fallo aunque Misión y Pases terminaron correctamente. Para reproducirlo basta con pasar `hydrate: false` en [entry.client.ts](src/entry.client.ts#L9) y abrir el Monitor en 5181. Al omitir la opción, el indicador queda limpio. [El comparador](test/render.mjs) comprueba el indicador en ambos modos.

[WebRouter.ts, línea 255](../../packages/effect-router/src/web/WebRouter.ts#L255) comprueba si se proporcionó la opción al registrar la decisión. El valor explícito `false` también satisface ese criterio. [Rows.ts, línea 129](../../packages/effect-router-devtools/src/Rows.ts#L129) marca toda decisión negativa como fallo y [Shell.ts, línea 562](../../packages/effect-router-devtools/src/ui/Shell.ts#L562) suma esas filas al indicador.

**Propuesta.** Usar la misma condición de activación al buscar el payload y al registrar la decisión. Probar por separado opción omitida, `false`, `true` sin payload y `true` con identidad de sesión incompatible. Conservar los diagnósticos de rechazo cuando sí se solicitó hidratación.
