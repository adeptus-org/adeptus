# Switchyard Supply

Demo de navegación comercial con Adeptus. El catálogo contiene 14 productos ficticios y 23 imágenes WebP locales. Las rutas usan `Route.define`, las lecturas usan `Query.define` y las páginas usan `Page.template`. El servidor y el navegador montan la misma definición de `WebRouter`.

## Workers de Cloudflare

La configuración define `adeptus-supply` para la tienda y `adeptus-supply-api` para el catálogo. Para probar ambos sin desplegar, usa el modo local de la siguiente sección.

Al abrir una ficha directamente, el Worker de la tienda ejecuta las queries de Adeptus contra el Worker de la API por HTTPS y entrega el detalle en el HTML inicial. Al hidratar, el cliente adopta una vez el detalle enviado en el documento y conserva el DOM de la ficha. El catálogo y la bolsa se hidratan desde sus entradas de caché. Al elegir otro producto, el navegador pide su detalle directamente al dominio de la API. El catálogo contiene resúmenes y las variantes, la descripción y el inventario de cada producto llegan en su respuesta de detalle.

La bolsa usa una cookie propia de la tienda. El navegador envía sus cambios al Worker de la tienda, que los reenvía por HTTPS a la API. Un Durable Object con SQLite conserva cada bolsa y serializa sus cambios. Las imágenes, el CSS y el JavaScript se sirven desde el Worker de la tienda.

## Ejecutar

Supply es un proyecto del workspace que declara `@adeptus/core` como dependencia. Instala las dependencias y compila el framework siguiendo el README de la raíz. Desde este directorio, inicia la tienda con Vite+.

```sh
SUPPLY_LOCAL_API=1 npm run dev
```

La tienda se abre en [127.0.0.1:5183](http://127.0.0.1:5183) con la API de desarrollo en el mismo proceso y las bolsas en memoria. Para usar la API desplegada, omite `SUPPLY_LOCAL_API` y configura `SUPPLY_API_ORIGIN` con la URL del Worker. `PORT` cambia el puerto de la tienda. Para medir con el build de producción, ejecuta

```sh
npm run build
SUPPLY_LOCAL_API=1 npm run start
```

### Publicar ambos Workers

Con una cuenta de Cloudflare autenticada por `cf auth login`, ejecuta desde este directorio

```sh
npm run deploy:api
npm run deploy:storefront
```

Para otra cuenta, configura `SUPPLY_API_ORIGIN` al desplegar la tienda con la URL que imprima el primer comando. El despliegue del storefront incluye el build SSR y los assets.

## Recorridos

| Recorrido                                        | Qué observar                                                                                                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                              | Arrastra la superficie o usa las flechas. La rueda desplaza el catálogo, el gesto de pinza y los controles de zoom cambian su escala. Surface y Rows comparten URL. Atrás recupera la posición al salir de una ficha.     |
| `/collections/field-kit` y `/categories/apparel` | Al entrar desde el catálogo ya cargado, el título, el color y los productos cambian mientras el servidor confirma el inventario. Los dos límites de precio se guardan en `filter.v.price.gte` y `filter.v.price.lte`.     |
| `/products/mile-marker-tee?Size=Medium`          | La ficha translúcida se abre sobre el catálogo. En un acceso directo, el HTML ya incluye imágenes, variantes y enlaces del carrusel. Elegir una talla reemplaza la misma entrada del historial. Extra large está agotada. |
| `/search?q=radio`, `/stickers`                   | La búsqueda refleja el término en la URL. Stickers abre una bandeja sobre el catálogo y cada calcomanía lleva a su ficha.                                                                                                 |
| Bolsa y `/cart`                                  | La cabecera abre la bolsa sobre la ruta actual. La URL directa presenta una página completa. Las cantidades y subtotales pertenecen a la sesión y sobreviven a una recarga.                                               |
| `/products/digital-gift-card`, `/checkout`       | La tarjeta admite seis valores, destinatario, mensaje y fecha. El checkout muestra el resumen local de la compra simulada.                                                                                                |
| `/about`, `/faq`, `/terms-of-service`            | Las páginas informativas se abren sobre el catálogo. El menú también ofrece la suscripción de prueba.                                                                                                                     |

### Del canvas a otra ficha

Desde `/`, abre **Relay Radio** y elige **Mile Marker Tee** en la banda inferior. Con **High latency**, la miniatura de la camiseta pulsa mientras la URL y la ficha siguen en la radio. Si eliges otro producto durante la espera, el indicador pasa a esa miniatura. Cuando llega el detalle del último producto elegido, cambia la URL, la cámara viaja hasta él y se muestran sus datos. Si la petición falla, puedes volver a intentar desde el mismo carrusel. Todas las fichas comparten la misma banda de productos, en el orden del catálogo. Las flechas recorren toda la tienda y conectan el último producto con el primero. En pantallas estrechas puedes deslizar la banda para ver más miniaturas.

Atrás vuelve al catálogo y Adelante recupera la última ficha abierta. En móvil el panel ocupa la parte inferior y el carrusel permanece accesible mientras se desplaza el detalle. Con movimiento reducido, la miniatura pendiente tiene un indicador fijo y la cámara se posiciona directamente.

## Comparar con latencia

Abre **Menu → Network lab**, selecciona un perfil y abre una ficha por primera vez. Para el recorrido entre fichas, observa cuándo cambia la URL, cuándo comienza el movimiento del canvas y cuándo aparece el selector de variantes del destino. Usa las miniaturas para ir de A a B, volver a A y elegir B de nuevo. Cada clic hace un GET del producto, incluso cuando acabas de visitarlo. **Reload this document** inicia una nueva petición SSR con el perfil activo.

| Perfil                                           | Espera antes de responder | Transferencia                                |
| ------------------------------------------------ | ------------------------: | -------------------------------------------- |
| Real network (predeterminado con la API externa) |             0 ms añadidos | Red real                                     |
| Fast                                             |                     35 ms | Normal                                       |
| High latency                                     |                  1.200 ms | Normal                                       |
| Limited bandwidth                                |                    300 ms | Bloques de 512 bytes a 4 KiB/s por respuesta |
| Service unavailable                              |                    100 ms | HTTP 503                                     |

El perfil se guarda en cookies de la sesión. La opción **Apply to product images too** extiende el perfil a las siguientes peticiones de imágenes. El documento, el código del cliente y los controles del laboratorio siguen disponibles para recuperar la tienda.

La caché del servidor vive durante la petición SSR. El navegador puede reutilizar el catálogo completo durante 30 segundos (`Cache-Control: private, max-age=30`). Con esos datos, el cliente puede mostrar una colección, categoría o búsqueda mientras espera la confirmación de la API. El resultado filtrado, la ficha de producto y la bolsa usan `private, no-store`, así que cada nueva consulta pasa por el perfil de red activo.

Las miniaturas se construyen con los resúmenes del catálogo. En una ráfaga de selecciones, los GET de productos anteriores pueden completar su transferencia. El panel presenta únicamente el destino que siga seleccionado.

En DevTools, filtra por el dominio de la API para ver los GET del carrusel. Cada respuesta pública expone en `Server-Timing` la demora artificial añadida. La duración observada en el navegador incluye la red y el procesamiento. Para comparar frameworks, ambos frontends pueden consumir esta misma API con el mismo perfil y recorrido. Cloudflare puede atender ambos Workers desde el mismo centro de datos. El sitio público de Shopify tiene su propia infraestructura y otros recursos.

| Método y URL                            | Función                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| `GET /api/catalog`                      | Resúmenes de productos y facetas. Admite `collection`, `category`, `min`, `max` y `q`. |
| `GET /api/products/:slug`               | Ficha con fotografías, opciones, precios e inventario por variante.                    |
| `GET /api/cart`                         | Bolsa de la sesión.                                                                    |
| `POST /api/cart`, `PATCH /api/cart`     | Añadir o fijar la cantidad de una línea. Cantidad cero en PATCH la elimina.            |
| `GET /api/network`, `POST /api/network` | Leer o cambiar el perfil. El panel funciona también durante el fallo simulado.         |
| `POST /api/newsletter`                  | Validar una dirección y devolver la confirmación simulada.                             |

En Cloudflare cada bolsa persiste en SQLite. Las compras, la entrega de tarjetas y la suscripción son simuladas.

## Referencia y alcance

En Shopify Supply observamos que Surface y Rows conservan la misma URL, la bolsa de la cabecera se abre sobre la página y las variantes reemplazan la entrada del historial. Una colección cambió de URL y empezó a reorganizar sus productos antes de recibir el fragmento HTML de Remix. En esta implementación la confirmación llega como JSON, y el renderer de Adeptus actualiza la vista. La marca, el catálogo y la composición visual de Switchyard son propios. [Tienda de referencia](https://shopify.supply/) · [Colección de referencia](https://shopify.supply/collections/dev-mode) · [Bolsa directa](https://shopify.supply/cart)

## Verificar

```sh
npm exec -- playwright install chromium webkit
npm run build
SUPPLY_PRODUCTION=1 npm test
SUPPLY_PRODUCTION=1 ENGINE=webkit node --test store.test.mjs product-navigation.test.mjs
npm run test:live
```

Las pruebas de `npm test` arrancan su servidor aislado en un puerto libre. La prueba `cloud/live.test.mjs` visita los dos Workers públicos y comprueba una navegación desde el carrusel y que añadir un producto a la bolsa funciona sin JavaScript. Puedes cambiar los hosts de esta última con `SUPPLY_STOREFRONT_ORIGIN` y `SUPPLY_API_ORIGIN`. Las pruebas locales comprueban contenido SSR, hidratación, estados intermedios con latencia, caché e historial, transiciones, filtros, gestos de interfaz, mutaciones de la bolsa y aislamiento entre sesiones.
