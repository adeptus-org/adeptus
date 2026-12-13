import { gzipSync } from "node:zlib"
import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({
  plugins: [
    adeptus({ customHost: true, scriptNonce: false }),
    {
      name: "compress-store-assets",
      apply: "build",
      applyToEnvironment: environment => environment.name === "client",
      generateBundle(_, bundle) {
        for (const file of Object.values(bundle)) {
          if (/\.(css|js)$/.test(file.fileName)) {
            const source = file.type === "asset" ? file.source : file.code
            this.emitFile({ type: "asset", fileName: file.fileName + ".gz", source: gzipSync(source) })
          }
        }
      },
    },
  ],
})
