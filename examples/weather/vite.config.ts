import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"
import { devtoolsBridge } from "@adeptus/devtools/vite"

const token = process.env.ROUTER_DEVTOOLS_TOKEN

export default defineConfig({
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [
    devtoolsBridge({ headless: token ? { token } : undefined }),
    adeptus(),
  ],
  test: { include: ["test/**/*.test.ts"] },
})
