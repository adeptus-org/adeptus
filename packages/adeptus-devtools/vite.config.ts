import { defineConfig } from "vite-plus"
import { preserveNamespaces } from "../../scripts/pack-namespaces"

const entry = {
  index: "src/index.ts",
  vite: "src/vite/index.ts",
  headless: "src/Headless.ts",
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
