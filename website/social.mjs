// Generate the static link preview independently of the docs build.
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { hero } from "./src/hero.ts"

const asset = async (url, mime) => `data:${mime};base64,${await readFile(url, "base64")}`
const art = await asset(new URL("./public/observatory.webp", import.meta.url), "image/webp")
const logo = await asset(new URL("./public/adeptus.svg", import.meta.url), "image/svg+xml")
const inter = await asset(
  new URL(import.meta.resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")),
  "font/woff2",
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await page.setContent(`<!doctype html><html lang="en"><style>
    @font-face { font-family: Inter; font-weight: 100 900; src: url("${inter}") }
    body { margin: 0; display: flex; align-items: center; height: 100vh; background: linear-gradient(110deg,#fff3de,#ffe6c7); color: #261931 }
    .art { position: absolute; inset: 0 0 0 auto; width: 592px; height: 100%; object-fit: cover; object-position: left center;
      mask-image: linear-gradient(to right, transparent, #0002 5%, #000c 16%, black 25%) }
    main { position: relative; margin-left: 60px; width: 575px }
    .logo { display: block; width: 200px }
    h1 { margin: 36px 0 24px; font: bold 51px/1.08 Georgia, serif; letter-spacing: -.055em }
    em { display: block; font-weight: normal; font-size: 1.18em; color: #963812 }
    p { margin: 0; width: 536px; font: 440 26px/1.39 Inter, sans-serif; letter-spacing: -.024em; color: #493440; text-wrap: pretty }
  </style><img class="art" src="${art}" alt=""><main><img class="logo" src="${logo}" alt="Adeptus"><h1><span></span><em></em></h1><p></p></main></html>`)
  await page.evaluate(async ({ headline, emphasis, description }) => {
    document.querySelector("span").textContent = headline
    document.querySelector("em").textContent = emphasis
    document.querySelector("p").textContent = description
    await document.fonts.ready
    await Promise.all(Array.from(document.images, (image) => image.decode()))
  }, hero)
  await page.screenshot({ path: fileURLToPath(new URL("./public/social.jpg", import.meta.url)), quality: 94 })
} finally {
  await browser.close()
}
