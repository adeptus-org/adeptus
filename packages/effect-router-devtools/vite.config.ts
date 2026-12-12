import { defineConfig } from "vite-plus"

export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
  pack: {
    unbundle: true,
    entry: {
      index: "src/index.ts",
      vite: "src/vite/index.ts",
      headless: "src/Headless.ts",
    },
    deps: { neverBundle: true },
    dts: true,
    format: "esm",
    fixedExtension: false,
    target: "es2024",
  },
})
