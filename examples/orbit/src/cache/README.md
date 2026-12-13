# Laboratorio HTTP

Abre `/cache` y pulsa **Comparar ×2**. Selecciona una lectura para ver la URL, los validadores enviados al origen y los encabezados de la respuesta. El historial local de `CacheLab` conserva 30 filas. **Reiniciar** crea otra URL en la siguiente consulta, sin borrar el resto de la caché del navegador.

| Experimento | Qué comprobar |
| --- | --- |
| No-cache o Last-Modified | La segunda lectura puede revelar un 304 en origen y un 200 en cliente. |
| Public | Publica v2 después de consultar v1. Prueba `default` y luego `reload`. |
| Private o S-maxage | Alterna entre navegador y proxy para contrastar sus decisiones. |
| Vary | Alterna ES, EN y ES sobre la misma URL. |
| Stale-while-revalidate | En el proxy, consulta, publica v2, espera 2 s y consulta dos veces. |
| Stale-if-error | En el proxy, consulta, espera 2 s, simula el fallo y consulta antes de 30 s. El origen debe registrar un 503 y el cliente conservar v1. |
| Validación obligatoria | Prueba `max-stale=60` sobre una copia caducada con y sin obligación de validar. |

El navegador aplica [Fetch](https://developer.mozilla.org/en-US/docs/Web/API/Request/cache). El proxy local mantiene una caché compartida por experimento en el proceso de SSR y evalúa [las políticas HTTP](https://www.rfc-editor.org/rfc/rfc9111.html) con `http-cache-semantics`. La respuesta exterior lleva `no-store` para aislar el proxy. `x-orbit-policy` identifica la política interior. Este entorno permite comparar decisiones sin desplegar una CDN. El laboratorio emite `no-transform`, pero no ensaya una transformación de contenido.

## Cómo comprobar una lectura

En DevTools abre Timeline y busca `originStatus=304`, `representation=reused` o `cacheLayer=proxy`. Cada grupo HTTP tiene su propia escala. Desde MCP, `get_trace` devuelve esos mismos campos en `HttpReadRecorded`. El laboratorio hace las peticiones de control. El router no las añade a las consultas normales.

Cada intento lleva un identificador en `x-orbit-attempt`. La lectura de control con `no-store` pide el registro de ese intento en la misma sesión. El servidor conserva los últimos 30 registros. El identificador queda fuera de la URL, de `Vary` y del journal. Un 200 del navegador puede traer un marcador `x-orbit-issued` anterior a la lectura. Eso prueba que se reutilizó el cuerpo, incluso cuando no se observó una respuesta del origen. En el proxy, la decisión de caché indica qué cuerpo recibió el cliente.

Si falla el control o ya salió el registro de la ventana, la respuesta de Fetch sigue visible. Un guion en Origen indica que faltó evidencia. Sin una prueba independiente del cuerpo entregado, la representación queda como `unobserved`.

El tiempo de la tabla incluye la consulta y la lectura del cuerpo, excluyendo las llamadas de control. Para [revalidaciones en segundo plano](https://www.rfc-editor.org/rfc/rfc5861.html) del navegador se espera 120 ms antes de observar. Las decisiones reales dependen del motor y de si su caché está habilitada.

Ejecuta `node test/cache.browser.mjs` desde `examples/orbit`. Las pruebas usan perfiles temporales independientes y descartan los perfiles al terminar. En Playwright, WebKit con perfil efímero devolvió 200 de red en cada lectura. Con el perfil en disco pudimos verificar 304 y reutilización de respuestas frescas en ambos motores.
