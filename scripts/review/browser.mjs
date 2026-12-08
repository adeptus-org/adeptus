import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { createServer } from "vite"
import { chromium, webkit } from "playwright"

let server
let browser
let base
const engine = process.env.ENGINE ?? "chromium"
const mode = process.env.MODE ?? "native"
before(async () => {
  server = await createServer({cacheDir:"node_modules/.vite-review-browser",server:{host:"127.0.0.1",port:0},logLevel:"error"})
  await server.listen()
  base = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await ({chromium,webkit})[engine].launch(engine==="chromium" ? {ignoreDefaultArgs:["--disable-back-forward-cache"]} : {})
})
after(async () => { await browser?.close(); await server?.close() })
async function atHome(t, init) {
  const page = await browser.newPage({viewport:{width:900,height:700},reducedMotion:"reduce"})
  t.after(() => page.close())
  await page.addInitScript(mode => localStorage.setItem("effect-router:commit", mode), mode)
  if (init) await page.addInitScript(init)
  await page.goto(base)
  await page.locator("[data-project=atlas]").waitFor()
  return page
}
test("el foco permanece en el destino después de reemplazar loadingView", async t => {
  const page = await atHome(t)
  await page.evaluate(() => { const move=navigation.navigate("/activity"); void Promise.allSettled([move.committed,move.finished]) })
  await page.locator(".activity-list li").first().waitFor()
  const active = await page.evaluate(() => [document.activeElement.tagName,document.activeElement.hasAttribute("data-router-focus")])
  assert.deepEqual(active,["H1",true])
})
for (const method of ["pushState","replaceState"]) {
  test("URL y contenido siguen sincronizados después de history." + method, async t => {
    const page = await atHome(t)
    await page.evaluate(method => history[method]({widget:true},"","/activity"), method)
    // La respuesta de la demo tarda 600ms. Esperar al contenido definitivo, no al skeleton.
    await page.waitForFunction(() => location.pathname === "/activity" && document.querySelector(".activity-list"), undefined, {timeout:3000})
  })
}
test("Atrás devuelve también el desplazamiento horizontal de la entrada", async t => {
  const page = await atHome(t)
  await page.addStyleTag({content:"html{scroll-behavior:auto!important} body{min-width:2000px!important}"})
  await page.evaluate(()=>window.scrollTo({left:350,top:0,behavior:"instant"}))
  assert.equal(await page.evaluate(()=>scrollX),350)
  await page.evaluate(()=>{ const move=navigation.navigate("/projects/abc"); void Promise.allSettled([move.committed,move.finished]) })
  await page.waitForURL(base+"/projects/abc")
  await page.locator("#view h1").waitFor()
  await page.evaluate(()=>window.scrollTo({left:0,top:0,behavior:"instant"}))
  await page.evaluate(()=>{ const move=navigation.back(); void Promise.allSettled([move.committed,move.finished]) })
  await page.waitForURL(base+"/")
  await page.locator("[data-project=atlas]").waitFor()
  await page.waitForFunction(()=>window.scrollX===350, undefined, {timeout:1500})
})

test("el reemplazo HMR cierra el ámbito de los controles antes de volver a montarlos", async t => {
  const page = await atHome(t, () => {
    window.controlSignals = []
    const add = EventTarget.prototype.addEventListener
    EventTarget.prototype.addEventListener = function(type, listener, options) {
      if (this instanceof HTMLElement && this.id === "via-router" && type === "click") {
        window.controlSignals.push(options?.signal)
      }
      return add.call(this, type, listener, options)
    }
  })
  assert.deepEqual(await page.evaluate(() => window.controlSignals.map(signal => signal?.aborted)), [false])
  const client = server.environments.client
  const main = await client.moduleGraph.getModuleByUrl("/src/demo/entry.client.ts")
  assert.ok(main)
  await client.reloadModule(main)
  await page.waitForFunction(() => window.controlSignals.length === 2)
  assert.deepEqual(await page.evaluate(() => window.controlSignals.map(signal => signal?.aborted)), [true, false])
  await page.locator("[data-project=atlas]").waitFor()
})
test("lo que viaja del enlace pulsado lleva su nombre en la View Transition", async t => {
  const page = await atHome(t)
  await page.emulateMedia({reducedMotion:"no-preference"})
  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document)
    window.flights = []
    document.startViewTransition = (options) => {
      window.flights.push([...document.querySelectorAll("[data-router-flight]")].map((element) => element.style.viewTransitionName).filter(Boolean))
      return start(options)
    }
  })
  await page.locator("[data-project=atlas] a").first().click()
  await page.waitForFunction(() => window.flights.length > 0, undefined, {timeout:5000})
  assert.deepEqual(await page.evaluate(() => window.flights[0]), ["project-art"])
})
