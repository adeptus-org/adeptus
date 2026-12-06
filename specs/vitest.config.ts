import { defineConfig } from "vitest/config"

// The runs that confirm, on the code itself, what the models in specs/ found.
// Apart from the suite in test/: `npx vitest run --config specs/vitest.config.ts`.
export default defineConfig({
  test: {
    include: ["specs/confirm/**/*.test.ts"],
    environment: "node",
  },
})
