import { defineConfig } from "vite-plus"
import { compressAssets } from "./compress"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig(async ({ mode }) => ({
  plugins: [
    adeptus({ customHost: true, scriptNonce: false, adapter: mode === "cloudflare" ? "cloudflare" : "node" }),
    mode === "cloudflare" && (await import("@cloudflare/vite-plugin")).cloudflare(),
    mode !== "cloudflare" && process.env.ALCHEMY_CLOUDFLARE_VITE_INJECTED !== "1" && compressAssets,
  ],
}))
