# Switchyard Supply

Demo de navegación comercial con Effect Router. El catálogo contiene 14 productos ficticios y 23 imágenes WebP locales. Las rutas usan `Route.define`, las lecturas usan `Query.define` y las páginas usan `Page.template`. El servidor y el navegador montan la misma definición de `WebRouter`.

## Ejecutar

Desde la raíz del repositorio, con Node 25 y las dependencias de `npm ci`, ejecuta:

```sh
npm run dev:supply
```

La tienda se abre en [127.0.0.1:5183](http://127.0.0.1:5183). La variable `PORT` permite elegir otro puerto. Para medir tiempos, usa el build de producción:

```sh
npm run build:supply
npm run start:supply
```

## Recorridos

| Recorrido | Qué observar |
| --- | --- |
| `/` | Arrastra la superficie o usa las flechas. La rueda desplaza el catálogo, el gesto de pinza y los controles de zoom cambian su escala. Surface y Rows comparten URL. Atrás recupera la posición al salir de una ficha. |
| `/collections/field-kit` y `/categories/apparel` | Al entrar desde el catálogo ya cargado, el título, el color y los productos cambian mientras el servidor confirma el inventario. Los dos límites de precio se guardan en `filter.v.price.gte` y `filter.v.price.lte`. |
| `/products/mile-marker-tee?Size=Medium` | La ficha translúcida se abre sobre el catálogo. En un acceso directo, el HTML ya incluye imágenes, variantes y enlaces del carrusel. Elegir una talla reemplaza la misma entrada del historial. Extra large está agotada. |
| `/search?q=radio`, `/stickers` | La búsqueda refleja el término en la URL. Stickers abre una bandeja sobre el catálogo y cada calcomanía lleva a su ficha. |
| Bolsa y `/cart` | La cabecera abre la bolsa sobre la ruta actual. La URL directa presenta una página completa. Las cantidades y subtotales pertenecen a la sesión y sobreviven a una recarga. |
| `/products/digital-gift-card`, `/checkout` | La tarjeta admite seis valores, destinatario, mensaje y fecha. El checkout muestra el resumen local de la compra simulada. |
| `/about`, `/faq`, `/terms-of-service` | Las páginas informativas se abren sobre el catálogo. El menú también ofrece la suscripción de prueba. |

### Del canvas a otra ficha

Desde `/`, abre **Relay Radio** y elige **Mile Marker Tee** en la banda inferior. La URL cambia y la cámara viaja hasta la camiseta en el mismo canvas. Mientras llega la respuesta HTTP, la ficha de la radio sigue visible con sus controles inactivos. Al llegar los datos entran la fotografía, el título, la descripción y las variantes del nuevo producto. Todas las fichas comparten la misma banda de productos, en el orden del catálogo. Las flechas recorren toda la tienda y conectan el último producto con el primero. En pantallas estrechas puedes deslizar la banda para ver más miniaturas.

Atrás vuelve al catálogo y Adelante recupera la última ficha abierta. En móvil el panel ocupa la parte inferior y el carrusel permanece accesible mientras se desplaza el detalle. Con movimiento reducido, la cámara se posiciona directamente.

## Comparar con latencia

Abre **Menu → Network lab**, selecciona un perfil y abre una ficha por primera vez. Para el recorrido entre fichas, observa cuándo cambia la URL, cuándo comienza el movimiento del canvas y cuándo aparece el selector de variantes del destino. Vuelve atrás y repite el clic para medir una lectura caliente. **Reload this document** inicia una nueva petición SSR con el perfil activo.

| Perfil | Espera antes de responder | Transferencia |
| --- | ---: | --- |
| Fast | 35 ms | Normal |
| High latency | 1.200 ms | Normal |
| Limited bandwidth | 300 ms | Bloques de 512 bytes a 4 KiB/s por respuesta |
| Service unavailable | 100 ms | HTTP 503 |

El perfil se guarda en cookies de la sesión. La opción **Apply to product images too** extiende el perfil a las siguientes peticiones de imágenes. El documento, el código del cliente y los controles del laboratorio siguen disponibles para recuperar la tienda. Un corte durante SSR cancela las lecturas que pertenecen a esa petición. Las lecturas de catálogo y producto del router tienen una frescura de 30 segundos.

La API local sirve peticiones HTTP reales tanto durante SSR como durante la navegación. Otro frontend puede montar el mismo `createSupplyBackend()` y usar los mismos datos, sesiones, tiempos y errores. La comparación requiere el mismo perfil, el mismo estado de caché y el mismo recorrido en ambos frontends. El sitio público de Shopify tiene otros recursos, un catálogo mayor y una CDN.

| Método y URL | Función |
| --- | --- |
| `GET /api/catalog` | Resúmenes de productos y facetas. Admite `collection`, `category`, `min`, `max` y `q`. |
| `GET /api/products/:slug` | Ficha con fotografías, opciones, precios e inventario por variante. |
| `GET /api/cart` | Bolsa de la sesión. |
| `POST /api/cart`, `PATCH /api/cart` | Añadir o fijar la cantidad de una línea. Cantidad cero en PATCH la elimina. |
| `GET /api/network`, `POST /api/network` | Leer o cambiar el perfil. El panel funciona también durante el fallo simulado. |
| `POST /api/newsletter` | Validar una dirección y devolver la confirmación simulada. |

Las bolsas se guardan en memoria durante la vida del proceso. Las compras, la entrega de tarjetas y la suscripción son simuladas.

## Referencia y alcance

En Shopify Supply observamos que Surface y Rows conservan la misma URL, la bolsa de la cabecera se abre sobre la página y las variantes reemplazan la entrada del historial. Una colección cambió de URL y empezó a reorganizar sus productos antes de recibir el fragmento HTML de Remix. En esta implementación la confirmación llega como JSON, y el renderer de Effect Router actualiza la vista. La marca, el catálogo y la composición visual de Switchyard son propios. [Tienda de referencia](https://shopify.supply/) · [Colección de referencia](https://shopify.supply/collections/dev-mode) · [Bolsa directa](https://shopify.supply/cart)

## Verificar

```sh
npx playwright install chromium webkit
npm run build:supply
SUPPLY_PRODUCTION=1 npm run qa:supply
SUPPLY_PRODUCTION=1 ENGINE=webkit node --test supply/store.test.mjs supply/product-navigation.test.mjs
npm test
```

Las pruebas del demo arrancan su propio servidor en un puerto libre. Comprueban contenido SSR, hidratación, estados intermedios con latencia, caché e historial, transiciones, filtros, gestos de interfaz, mutaciones de la bolsa y aislamiento entre sesiones.
