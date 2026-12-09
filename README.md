# Effect Router

Framework full stack de TypeScript para definir rutas, cargar datos con Effect, renderizar la primera pantalla en el servidor y continuar la navegación en el navegador.

El paquete instalable es [effect-router](packages/effect-router/README.md). Sus exportaciones incluyen el núcleo, los adaptadores web y servidor, las plantillas y el servidor de desarrollo opcional para Vite. Las aplicaciones importan estas entradas por nombre de paquete. La [guía del router](docs/guia-del-router.md) explica las rutas, los servicios y la hidratación.

## Trabajar en el repositorio

Usa Node 24.22.0, indicado en `.node-version`. El workspace usa npm y contiene una versión fija de Vite+ de VoidZero. Para empezar desde un checkout nuevo, ejecuta estos comandos.

```sh
npm ci
npm exec -- playwright install chromium webkit
npm run build
npm run check
npm run qa:package
```

La instalación compila el framework. `npm run build` vuelve a construirlo y compila sus aplicaciones consumidoras. `npm run check` ejecuta el linter, comprueba los tipos y corre la suite de Vitest. `npm run qa:package` crea un tarball, verifica sus exportaciones en un consumidor externo y compila cada ejemplo en un directorio independiente con ese mismo tarball.

Los comandos nativos de Vite+ están disponibles con `npm exec -- vp`. Para trabajar sobre el framework y una aplicación a la vez, deja la compilación del paquete en modo observación en otra terminal.

```sh
npm run dev --workspace effect-router
```

## Aplicaciones de ejemplo

| Proyecto | Qué puedes probar | Comando desde la raíz |
| --- | --- | --- |
| [Playground](examples/playground/) | Navegación tipada, layouts, acciones y backend de prueba | `npm run dev:ssr` |
| [Market](examples/market/) | Mercado con datos en tiempo real, SSR y recursos en streaming | `npm run dev:ssr --workspace @effect-router-example/market` |
| [Switchyard Supply](examples/supply/README.md) | Catálogo, carrusel, hidratación y API externa en Cloudflare | `npm run dev:supply` |

Cada ejemplo tiene su propio manifest, configuración de Vite y comandos de build y prueba. En el workspace, npm enlaza su dependencia `effect-router` al paquete local. Para probarlo fuera del repositorio antes de su publicación, ejecuta `npm pack --workspace effect-router` en la raíz e instala el archivo resultante junto con Effect 4 en el proyecto consumidor.

## Verificación de los ejemplos

```sh
npm run e2e
npm run qa:public
npm run qa:stream
npm run qa:supply
```

`npm run qa:public:live` utiliza los servicios reales de Coinbase. La guía de Supply incluye los comandos para probar sus dos Workers.
