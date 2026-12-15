import { defineConfig } from "vite-plus"

export default defineConfig({
  fmt: { semi: false, printWidth: 120 },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["examples/market/alchemy/**"],
    // A conditional is said as one (AGENTS.md): see scripts/lint/conditionals.mjs.
    jsPlugins: ["./scripts/lint/conditionals.mjs"],
    rules: {
      "adeptus/no-match-as-if": "error",
      "adeptus/no-loop-over-option": "error",
    },
    // The packages' own code: no `any`, no `!` and no `@ts-` comments.
    overrides: [
      {
        files: ["packages/*/src/**"],
        rules: {
          "typescript/no-explicit-any": "error",
          "typescript/no-non-null-assertion": "error",
          "typescript/ban-ts-comment": "error",
        },
      },
    ],
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "examples/{playground,market,weather,orbit,tasks}/test/**/*.test.ts"],
    environment: "node",
  },
})
