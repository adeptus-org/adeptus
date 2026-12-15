import { defineConfig } from "vite-plus"

export default defineConfig({
  fmt: { semi: false, printWidth: 120 },
  check: { fmt: false },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["examples/market/alchemy/**"],
    // A conditional is said as one (AGENTS.md): see scripts/lint/conditionals.mjs.
    jsPlugins: ["./scripts/lint/conditionals.mjs"],
    rules: {
      "adeptus/no-match-as-if": "error",
      "adeptus/no-loop-over-option": "error",
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "examples/{playground,market,weather,orbit,tasks}/test/**/*.test.ts"],
    environment: "node",
  },
})
