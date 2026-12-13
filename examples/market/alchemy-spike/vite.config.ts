import { adeptus } from "@adeptus/core/vite"
import { defineConfig } from "vite-plus"
import { compatibilityDate, main } from "./config"

export default defineConfig(async ({ command }) => {
  // Alchemy injects its plugin in dev and deploy. Also allow a standalone vp build.
  const standalone = command === "build" && process.env.ALCHEMY_CLOUDFLARE_VITE_INJECTED !== "1"
  return {
    plugins: [
      adeptus({ adapter: "cloudflare" }),
      standalone && (await import("@alchemy.run/cloudflare-runtime/vite")).default({ main, compatibilityDate }),
    ],
  }
})
