// Drives the demo in real browsers, in both commit modes: `npm run e2e`.
// Starts its own Vite server; needs Playwright's browsers (npx playwright install chromium webkit).
import { chromium, webkit } from "playwright"
import { createServer } from "vite"

const server = await createServer({ server: { port: 5199, strictPort: true }, logLevel: "error" })
await server.listen()
const BASE = "http://localhost:5199"
const ORBITA = "/projects/732215c3-80d5-42c1-b515-10842e90b860"
const PRISMA = "/projects/62f6c459-e617-40b8-8506-e77225feae2b"
const ATLAS = "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d"

let failures = 0
const check = (name, ok, detail) => {
  if (!ok) failures++
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `  ${JSON.stringify(detail)}`}`)
}

const read = (page) =>
  page.evaluate(() => ({
    path: location.pathname + location.search + location.hash,
    h1: document.querySelector("h1")?.textContent,
    pending: document.querySelector("#pending").textContent,
    source: document.querySelector("#source").textContent,
    mode: document.querySelector("#mode").textContent,
    marker: window.__sameDocument === true,
    entries: navigation.entries().length,
  }))

// Waits and presses go through evaluate: Playwright's WebKit driver keeps waiting for a
// navigation that the page cancelled in its precommit handler.
async function until(page, fn, arg) {
  for (let i = 0; i < 200; i++) {
    if (await page.evaluate(fn, arg)) return
    await page.waitForTimeout(50)
  }
  throw new Error(`Timed out: ${fn}`)
}
const press = (page, selector) => page.$eval(selector, (element) => element.click())
const choose = (page, value) => page.$eval(`input[value=${value}]`, (element) => element.click())
const goBack = (page) => page.evaluate(() => void navigation.back())
const goForward = (page) => page.evaluate(() => void navigation.forward())
const settled = (page, h1) => until(page, (h1) => document.querySelector("h1")?.textContent === h1, h1)

async function scenario(type, mode) {
  const browser = await type.launch()
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
  await page.addInitScript((mode) => localStorage.setItem("effect-router:commit", mode), mode)
  await page.goto(BASE + "/")
  await settled(page, "Proyectos")
  await page.evaluate(() => (window.__sameDocument = true))
  const start = await read(page)
  console.log(`${type.name()} ${browser.version()}, pedido "${mode}" → modo ${start.mode}`)

  // 1. A link: the URL waits for the data.
  await page.evaluate(() => window.scrollTo(0, 400))
  await press(page, "[data-project=orbita] a")
  const during = await read(page)
  const left = await page.evaluate(() => scrollY) // where the list was left: the click scrolls the link into view
  check("el enlace no mueve la URL mientras carga", during.path === "/" && during.pending.startsWith("cargando"), during)
  await settled(page, "Órbita")
  const after = await read(page)
  const top = await page.evaluate(() => scrollY)
  const focused = await page.evaluate(() => document.activeElement?.tagName)
  check("commit tras la carga, scroll arriba y foco en el título", after.path === ORBITA && top === 0 && (focused === "H1" || focused === "H2"), { after, top, focused })

  // 2. Notes open state is kept in the entry; Back restores scroll after the data.
  await press(page, "summary")
  await page.waitForTimeout(100)
  await goBack(page)
  await settled(page, "Proyectos")
  await page.waitForTimeout(100)
  const back = await page.evaluate(() => scrollY)
  check("Atrás restaura el scroll de la lista", left > 0 && Math.abs(back - left) < 2, { back, left })
  await goForward(page)
  await settled(page, "Órbita")
  check("Adelante encuentra las notas abiertas (visit en la entrada)", await page.evaluate(() => document.querySelector("details").open), null)
  // Resources: the screen is drawn without them, and they arrive by themselves.
  await until(page, () => document.querySelector("[data-section=members] .notes-content")?.dataset.state === "Ready")
  const members = await page.evaluate(() => document.querySelector("[data-section=members] .notes-content").textContent)
  check("los resources llegan después del commit", members.includes("Ana Ibarra"), members)
  const motion = await page.evaluate(() => document.querySelector("style[data-effect-router-motion]")?.textContent ?? "")
  check("Motion escribe su CSS por tipo de view transition", motion.includes("active-view-transition-type(slide-in-end"), motion.slice(0, 80))
  await goBack(page)
  await settled(page, "Proyectos")

  // 3. A failure at the source: the user stays where they were.
  const entriesBefore = (await read(page)).entries
  await choose(page, "origin")
  await press(page, "[data-project=prisma] a")
  await until(page, () => document.querySelector("[data-project=prisma][data-status=error]") !== null)
  const source = await read(page)
  check("error en el origen: misma URL, mismo historial, mensaje en el enlace", source.path === "/" && source.entries === entriesBefore && source.h1 === "Proyectos", source)

  // 4. A failure at the destination.
  await choose(page, "destination")
  await press(page, "[data-project=prisma] a")
  await settled(page, "Proyecto no disponible")
  check("error en el destino: la página de error toma la pantalla", (await read(page)).path === PRISMA, await read(page))
  await goBack(page)
  await settled(page, "Proyectos")

  // 5. A jump to an anchor while a project loads does not cancel the load.
  await press(page, "[data-project=atlas] a")
  await page.waitForTimeout(200)
  await press(page, "a[href='#final']")
  await settled(page, "Atlas")
  check("un ancla durante la carga no la cancela", (await read(page)).path === ATLAS, await read(page))

  // 6. Every way to navigate goes through the navigate event, with no document load.
  await press(page, "#via-navigation")
  await settled(page, "Órbita")
  await press(page, "#via-location")
  await settled(page, "Prisma")
  await press(page, "#via-router")
  await until(page, () => document.querySelector("#navigate-result").textContent.includes("Committed"))
  const routed = await read(page)
  check("navigation.navigate, location.href y router.navigate, sin recargar el documento", routed.path === ATLAS && routed.marker, routed)

  // 7. A POST form reaches the loader with its body, and replaces its own entry.
  const beforePost = await read(page)
  await press(page, "form.search button")
  await until(page, () => document.querySelector(".detail-meta").textContent.includes("Sí"))
  check("formulario POST: el loader recibe formData", (await read(page)).marker, await read(page))
  const afterPost = await read(page)
  check("formulario POST a su propia página: reemplaza la entrada, no la repite", afterPost.entries === beforePost.entries, { before: beforePost.entries, after: afterPost.entries })

  // 7b. A link to the address on screen does not add an entry either.
  await page.evaluate((href) => {
    const move = navigation.navigate(href)
    move.committed.catch(() => undefined)
    move.finished.catch(() => undefined)
  }, ATLAS)
  await page.waitForTimeout(400)
  check("navegar a la dirección actual no repite la entrada", (await read(page)).entries === afterPost.entries, await read(page))

  // 8. A GET form.
  await page.goto(BASE + "/")
  await settled(page, "Proyectos")
  await page.evaluate(() => (window.__sameDocument = true))
  await page.$eval("input[name=q]", (input) => {
    input.value = "orb"
    input.form.requestSubmit()
  })
  await until(page, () => location.search === "?q=orb" && document.querySelectorAll(".project-card").length === 1)
  check("formulario GET: una navegación más", (await read(page)).marker, await read(page))

  // 8b. An immediate commit: the URL moves at once, the loading view shows, then the data.
  await press(page, "a[href='/activity']")
  await page.waitForTimeout(150)
  const immediate = await read(page)
  check("commit inmediato: la URL cambia al instante con su loadingView", immediate.path === "/activity" && immediate.h1 === "Actividad" && (await page.evaluate(() => !!document.querySelector(".skeleton"))), immediate)
  await until(page, () => document.querySelectorAll(".activity-list li").length === 3)
  check("commit inmediato: los datos llegan en el lugar", true, null)

  // 8c. A layout and its children: moving between them leaves the layout in place,
  // and a change to the key they share reaches the layout's head at once.
  await page.goto(BASE + ORBITA)
  await settled(page, "Órbita")
  await page.fill("textarea[name=draft]", "borrador")
  await page.evaluate(() => {
    document.querySelector(".detail-hero").dataset.mark = "same"
  })
  await press(page, "a[data-router-link=tab-editar]")
  await until(page, () => document.querySelector("input[name=title]") !== null)
  const stayed = await page.evaluate(() => ({
    same: document.querySelector(".detail-hero")?.dataset.mark === "same",
    draft: document.querySelector("textarea[name=draft]")?.value,
    tab: document.querySelector(".tab[aria-current]")?.textContent,
  }))
  check("layout: cambiar de hija no lo desmonta y conserva su estado local", stayed.same && stayed.draft === "borrador" && stayed.tab === "Editar título", stayed)
  await page.$eval("input[name=title]", (input) => {
    input.value = "Órbita II"
    input.form.requestSubmit()
  })
  await settled(page, "Órbita II")
  check("layout: el título que cambia la hija llega al encabezado sin redibujarlo", await page.evaluate(() => document.querySelector(".detail-hero")?.dataset.mark === "same"), null)
  await goBack(page)
  await until(page, () => document.querySelector("[data-section=notes]") !== null)
  const backed = await read(page)
  check("misma clave: Atrás a Detalles muestra el título nuevo", backed.path === ORBITA && backed.h1 === "Órbita II", backed)

  // 9. Entered by its address with nothing kept: the route's skeleton, then the data.
  // (The tab's sessionStorage, where the data cache keeps what it holds, is emptied first.)
  await page.evaluate(() => {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith("effect-router:")) sessionStorage.removeItem(key)
  })
  await page.goto(BASE + ATLAS, { waitUntil: "commit" })
  await until(page, () => document.querySelector("#view .skeleton") !== null || document.querySelector("#view h1") !== null)
  check("entrada directa sin nada guardado: el loadingView (skeleton)", await page.evaluate(() => document.querySelector("#view .skeleton") !== null), await read(page))
  await settled(page, "Atlas")

  // 10. F5 draws what the entry kept at once, and loads it again behind it.
  await press(page, "form.search button")
  await until(page, () => document.querySelector(".detail-meta")?.textContent.includes("Sí"))
  await until(page, () => document.querySelector("[data-section=members] .notes-content")?.dataset.state === "Ready")
  await page.$eval("[data-section=members]", (details) => (details.open = true))
  await page.waitForTimeout(100)
  await page.reload({ waitUntil: "commit" }) // the browser's own reload: a new document, like F5
  await until(page, () => document.querySelector("#view h1") !== null || document.querySelector("#view .skeleton") !== null)
  const first = await page.evaluate(() => ({
    skeleton: document.querySelector("#view .skeleton") !== null,
    favorite: document.querySelector(".detail-meta")?.textContent,
    members: document.querySelector("[data-section=members] .notes-content")?.dataset.state,
    source: document.querySelector("#source").textContent,
  }))
  check(
    "F5: lo guardado en la entrada se pinta al instante, sin skeleton, con sus resources",
    !first.skeleton && first.favorite?.includes("Sí") && first.members === "Ready" && first.source.includes("entrada"),
    first,
  )
  await until(page, () => document.querySelector(".detail-meta").textContent.includes("No"))
  const revalidated = await page.evaluate(() => document.querySelector("#source").textContent)
  check("F5: la revalidación reemplaza los datos (el favorito vivía en memoria)", revalidated === "red", revalidated)
  const kept = await page.evaluate(() => document.querySelector("[data-section=members]").open)
  check("F5 conserva la visita (state de la entrada)", kept, null)

  await browser.close()
}

// With the data cache over localStorage, another tab draws what the first one loaded
// at once, and loads it again behind it.
async function anotherTab(type) {
  const browser = await type.launch()
  const context = await browser.newContext()
  await context.addInitScript(() => localStorage.setItem("effect-router:storage", "local"))
  const first = await context.newPage()
  await first.goto(BASE + PRISMA)
  await settled(first, "Prisma")
  const second = await context.newPage()
  await second.goto(BASE + PRISMA, { waitUntil: "commit" })
  await until(second, () => document.querySelector("#view h1") !== null || document.querySelector("#view .skeleton") !== null)
  const seen = await second.evaluate(() => ({
    skeleton: document.querySelector("#view .skeleton") !== null,
    h1: document.querySelector("#view h1")?.textContent,
    source: document.querySelector("#source").textContent,
  }))
  console.log(`${type.name()}, otra pestaña con localStorage`)
  check("otra pestaña dibuja lo que guardó la primera, sin skeleton, y revalida", !seen.skeleton && seen.h1 === "Prisma" && seen.source.includes("localStorage"), seen)
  await until(second, () => document.querySelector("#source").textContent === "red")
  await browser.close()
}

// Activity goes by its response's Cache-Control (max-age=3, stale-while-revalidate=20):
// fresh, then stale and revalidated with a conditional request that gets a 304.
async function httpFreshness(type) {
  const browser = await type.launch()
  const page = await browser.newPage()
  const stats = async () => (await page.request.get(BASE + "/api/stats")).json()
  const source = () => page.evaluate(() => document.querySelector("#source").textContent)
  // Start right after the endpoint's content changes (every 5 seconds).
  await new Promise((resolve) => setTimeout(resolve, 5000 - (Date.now() % 5000) + 50))
  await page.goto(BASE + "/activity")
  await until(page, () => document.querySelectorAll(".activity-list li").length === 3)
  const first = await stats()
  console.log(`${type.name()}, frescura por headers HTTP`)
  await press(page, ".brand")
  await settled(page, "Proyectos")
  await press(page, "a[href='/activity']")
  await page.waitForTimeout(100)
  check("dentro de max-age: del cache, sin pedir nada", (await source()) === "cache" && (await stats()).full === first.full, await source())
  await press(page, ".brand")
  await settled(page, "Proyectos")
  await page.waitForTimeout(2700)
  await press(page, "a[href='/activity']")
  await page.waitForTimeout(100)
  check("vencido pero dentro de stale-while-revalidate: se pinta al instante", (await source()).includes("revalidando"), await source())
  await until(page, () => document.querySelector("#source").textContent === "red")
  const after = await stats()
  // The 304 needs the browser's own HTTP cache, which Playwright's WebKit runs without
  // (a second identical fetch reaches the server): there the request is a full one.
  const withCache = await page.evaluate(async () => {
    const before = await (await fetch("/api/stats", { cache: "no-store" })).json()
    await fetch("/api/activity")
    const middle = await (await fetch("/api/stats", { cache: "no-store" })).json()
    return middle.full === before.full
  })
  if (withCache) {
    check("la revalidación es condicional (no-cache + ETag) y recibe un 304", after.notModified === first.notModified + 1, { first, after })
  } else {
    console.log("  · 304 no comprobado: este navegador de prueba no tiene cache HTTP")
  }
  await browser.close()
}

try {
  for (const type of [chromium, webkit]) {
    for (const mode of ["native", "emulated"]) await scenario(type, mode)
    await anotherTab(type)
    await httpFreshness(type)
  }
} finally {
  await server.close()
}
console.log(failures ? `\n${failures} fallaron` : "\nTodo bien")
process.exit(failures ? 1 : 0)
