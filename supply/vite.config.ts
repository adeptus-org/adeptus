import { gzipSync } from "node:zlib"
import { defineConfig } from "vite"

export default defineConfig(({ isSsrBuild }) => ({
  publicDir: isSsrBuild ? false : "supply/public",
  plugins: isSsrBuild ? [] : [{
    name: "compress-store-assets",
    apply: "build",
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        if (/\.(css|js)$/.test(file.fileName)) {
          const source = file.type === "asset" ? file.source : file.code
          this.emitFile({ type: "asset", fileName: file.fileName + ".gz", source: gzipSync(source) })
        }
      }
    },
  }],
  build: {
    outDir: isSsrBuild ? "supply/dist/server" : "supply/dist/client",
    rolldownOptions: { input: isSsrBuild ? "supply/entry.server.ts" : "supply/index.html" },
  },
}))
