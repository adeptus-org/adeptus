import { defineConfig } from "vite-plus"
import { preserveNamespaces } from "../../scripts/pack-namespaces"

const entry = {
  index: "src/index.ts",
  web: "src/web/index.ts",
  "web-advanced": "src/web/advanced.ts",
  server: "src/server/index.ts",
  "server-http": "src/server/http/index.ts",
  navigation: "src/navigation/index.ts",
  advanced: "src/advanced.ts",
  cache: "src/cache/index.ts",
  renderer: "src/renderer/index.ts",
  template: "src/renderer/template/index.ts",
  node: "src/node/index.ts",
  worker: "src/worker/index.ts",
  vite: "src/vite/index.ts",
  testing: "src/testing/index.ts",
  lint: "src/lint/index.ts",
  internal: "src/internal.ts",
  adeptus: "src/vite/Cli.ts",
}

export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
  pack: {
    unbundle: true,
    entry,
    plugins: [preserveNamespaces(import.meta.dirname, entry)],
    deps: { neverBundle: true },
    dts: true,
    format: "esm",
    fixedExtension: false,
    target: "es2024",
  },
})
