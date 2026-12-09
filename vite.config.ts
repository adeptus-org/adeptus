import { defineConfig } from "vite-plus"

export default defineConfig({
  fmt: { semi: false, printWidth: 120 },
  check: { fmt: false },
  lint: { options: { typeAware: true, typeCheck: true } },
  test: {
    include: ["packages/effect-router/test/**/*.test.ts", "examples/{playground,market}/test/**/*.test.ts"],
    environment: "node",
  },
})
