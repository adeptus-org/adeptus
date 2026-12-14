import { defineConfig } from "vite-plus"

export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
  pack: {
    unbundle: true,
    entry: {
      index: "src/index.ts",
      web: "src/web/index.ts",
      "web-advanced": "src/web/advanced.ts",
      server: "src/server/index.ts",
      "server-http": "src/server/http/index.ts",
      http: "src/http/index.ts",
      navigation: "src/navigation/public.ts",
      advanced: "src/advanced.ts",
      cache: "src/cache/index.ts",
      renderer: "src/renderer/index.ts",
      template: "src/renderer/template/index.ts",
      node: "src/node/index.ts",
      worker: "src/worker/index.ts",
      vite: "src/vite/index.ts",
      adeptus: "src/vite/Cli.ts",
    },
    deps: { neverBundle: true },
    dts: true,
    format: "esm",
    fixedExtension: false,
    target: "es2024",
  },
})
