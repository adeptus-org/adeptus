import { defineConfig } from "vite-plus"

export default defineConfig({
  fmt: {
    semi: false,
    printWidth: 120,
    ignorePatterns: [
      // Copies of third-party agent skills: kept as their authors wrote them.
      ".agents/**",
      ".claude/**",
      // Written by a script: formatting it by hand would only fight the next run.
      "scripts/api-docs-baseline.json",
      // Kept locally and out of the repository (see .gitignore).
      "skills/**",
      "design/**",
      "docs/**",
      "prototypes/**",
      "NOTES.md",
      "COMPARISON.md",
      "examples/next-market/**",
      "examples/remix-market/**",
      "examples/shared-market/**",
    ],
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["examples/market/alchemy/**"],
    // A conditional is said as one (AGENTS.md): see scripts/lint/conditionals.mjs.
    // A view draws its controls with @adeptus/ui (AGENTS.md): see packages/adeptus-ui/src/lint.ts.
    jsPlugins: ["./scripts/lint/conditionals.mjs", "@adeptus/ui/lint"],
    rules: {
      "adeptus/no-match-as-if": "error",
      "adeptus/no-loop-over-option": "error",
    },
    overrides: [
      // Applications describe their DOM; only the framework's packages drive it.
      {
        files: ["examples/**/src/**", "website/src/**", "packages/create-adeptus/templates/**"],
        rules: {
          "adeptus-dom/no-raw-control": "error",
          "adeptus-dom/no-imperative-dom": "error",
        },
      },
      // The orbit globe paints a canvas: there is no element tree for a view to describe. A
      // browser entry reports a failed start, when no view exists to draw the message.
      {
        files: ["examples/orbit/src/globe/**", "**/src/entry.client.ts"],
        rules: { "adeptus-dom/no-imperative-dom": "off" },
      },
      // The packages' own code: no `any`, no `!` and no `@ts-` comments.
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
