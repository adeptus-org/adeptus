import { defineConfig } from "vite-plus"

export default defineConfig({
  fmt: { semi: false, printWidth: 120 },
  check: { fmt: false },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["examples/market/alchemy-spike/**"],
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "examples/{playground,market,weather,orbit,tasks}/test/**/*.test.ts"],
    environment: "node",
  },
})
