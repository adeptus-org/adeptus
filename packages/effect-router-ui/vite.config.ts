import { defineConfig } from "vite-plus"

export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
  pack: {
    unbundle: true,
    entry: {
      index: "src/index.ts",
      primitive: "src/primitive.ts",
      accordion: "src/components/accordion.ts",
      dialog: "src/components/dialog.ts",
      "segmented-control": "src/components/segmented-control.ts",
      slider: "src/components/slider.ts",
      switch: "src/components/switch.ts",
      tabs: "src/components/tabs.ts",
      tooltip: "src/components/tooltip.ts",
    },
    deps: { neverBundle: true },
    dts: true,
    format: "esm",
    fixedExtension: false,
    target: "es2024",
  },
})
