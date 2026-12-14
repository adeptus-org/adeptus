import { gzipSync } from "node:zlib"
import type { Plugin } from "vite"

// Only the custom Node server reads precompressed files.
export const compressAssets: Plugin = {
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
}
