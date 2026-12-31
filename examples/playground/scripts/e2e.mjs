// Drives the demo in real browsers, in both commit modes: `npm run e2e`.
// Starts its own Vite server; needs Playwright's browsers (npx playwright install chromium firefox webkit).
import { once } from "node:events"
import { createServer as createHttpServer } from "node:http"
import { chromium, firefox, webkit } from "playwright"
import { createServer } from "vite"
import { startSsr } from "../server.mjs"

// Ports of its own, unless E2E_PORT says others (another checkout running its e2e at once).
const engineName = process.env.E2E_ENGINE
const allEngines = [chromium, firefox, webkit]
const engines = engineName === undefined ? allEngines : allEngines.filter((engine) => engine.name() === engineName)
if (engines.length === 0) throw new Error("E2E_ENGINE must be chromium, firefox or webkit")
const PORT = Number(process.env.E2E_PORT ?? 5199)
const server = await createServer({
  cacheDir: "node_modules/.vite-demo-e2e",
  server: { port: PORT, strictPort: true },
  logLevel: "error",
})
await server.listen()
const BASE = `http://localhost:${PORT}`
const ORBIT = "/projects/732215c3-80d5-42c1-b515-10842e90b860"
const PRISM = "/projects/62f6c459-e617-40b8-8506-e77225feae2b"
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
const choose = (page, value) =>
  page.$eval(`#scenario-panel [role=radio][data-value=${value}]`, (element) => element.click())
const goBack = (page) => page.evaluate(() => void navigation.back())
const goForward = (page) => page.evaluate(() => void navigation.forward())
const settled = (page, h1) => until(page, (h1) => document.querySelector("h1")?.textContent === h1, h1)

async function scenario(type, mode) {
  const browser = await type.launch()
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
  await page.addInitScript((mode) => localStorage.setItem("adeptus:commit", mode), mode)
  await page.request.post(BASE + "/api/reset")
  await page.goto(BASE + "/")
  await settled(page, "Projects")
  await page.evaluate(() => (window.__sameDocument = true))
  const start = await read(page)
  console.log(`${type.name()} ${browser.version()}, requested "${mode}" → using ${start.mode}`)

  // 1. A link: the URL waits for the data.
  await page.evaluate(() => window.scrollTo(0, 400))
  await press(page, "[data-project=orbita] a")
  // The navigate event reaches the router a turn after the click (its decision decodes
  // the address with the route's schemas first): read once the load is under way.
  await until(page, () => document.querySelector("#pending").textContent !== "ready" || location.pathname !== "/")
  const during = await read(page)
  const left = await page.evaluate(() => scrollY) // where the list was left: the click scrolls the link into view
  check("the URL stays put while the link loads", during.path === "/" && during.pending.startsWith("loading"), during)
  await settled(page, "Orbit")
  const after = await read(page)
  const top = await page.evaluate(() => scrollY)
  const focused = await page.evaluate(() => document.activeElement?.tagName)
  check(
    "the navigation commits after loading, scrolls to the top and focuses the heading",
    after.path === ORBIT && top === 0 && (focused === "H1" || focused === "H2"),
    { after, top, focused },
  )

  // 2. Notes open state is kept in the entry; Back restores scroll after the data.
  // Opening a section writes it into the query (?open=notes), replacing the entry:
  // the same screen, in place, without moving the scroll or growing the history.
  const entriesOpen = await page.evaluate(() => navigation.entries().length)
  const screenBefore = await page.evaluate(() => document.querySelector("#view h1"))
  await page.evaluate(() => window.scrollTo(0, 120))
  await press(page, "[data-section=notes] .notes-title")
  await until(page, () => location.search === "?open=notes")
  await page.waitForTimeout(100)
  const opened = await page.evaluate(() => ({
    entries: navigation.entries().length,
    scrollY,
    open: document.querySelector("[data-section=notes] .notes-title").getAttribute("aria-expanded") === "true",
    source: document.querySelector("#source").textContent,
  }))
  check(
    "opening a section replaces the URL with ?open=notes and preserves the scroll position",
    opened.entries === entriesOpen && opened.open && opened.scrollY === 120 && screenBefore !== null,
    opened,
  )
  await goBack(page)
  await settled(page, "Projects")
  await page.waitForTimeout(100)
  const back = await page.evaluate(() => scrollY)
  check("Back restores the list’s scroll position", left > 0 && Math.abs(back - left) < 2, { back, left })
  await goForward(page)
  await settled(page, "Orbit")
  check(
    "Forward restores the open notes section from the URL",
    await page.evaluate(
      () =>
        location.search === "?open=notes" &&
        document.querySelector("[data-section=notes] .notes-title").getAttribute("aria-expanded") === "true",
    ),
    null,
  )
  // Resources: the screen is drawn without them, and they arrive by themselves.
  await until(page, () => document.querySelector("[data-section=members] .notes-content")?.dataset.state === "Ready")
  const members = await page.evaluate(() => document.querySelector("[data-section=members] .notes-content").textContent)
  check("resources arrive after commit", members.includes("Ana Ibarra"), members)
  const motion = await page.evaluate(() => document.querySelector("style[data-adeptus-motion]")?.textContent ?? "")
  check(
    "Motion generates CSS for each view transition type",
    motion.includes("active-view-transition-type(slide-in-end"),
    motion.slice(0, 80),
  )
  await goBack(page)
  await settled(page, "Projects")

  // 3. A failure at the source: the user stays where they were.
  const entriesBefore = (await read(page)).entries
  await choose(page, "origin")
  await press(page, "[data-project=prisma] a")
  await until(page, () => document.querySelector("[data-project=prisma][data-status=error]") !== null)
  const source = await read(page)
  check(
    "a link error keeps the URL and history intact",
    source.path === "/" && source.entries === entriesBefore && source.h1 === "Projects",
    source,
  )

  // 4. A failure at the destination.
  await choose(page, "destination")
  await press(page, "[data-project=prisma] a")
  await settled(page, "Project unavailable")
  check("a destination error opens the error page", (await read(page)).path === PRISM, await read(page))
  await goBack(page)
  await settled(page, "Projects")

  // 5. A jump to an anchor while a project loads does not cancel the load.
  await press(page, "[data-project=atlas] a")
  await page.waitForTimeout(200)
  await press(page, "a[href='#final']")
  await settled(page, "Atlas")
  check("jumping to an anchor keeps the pending request alive", (await read(page)).path === ATLAS, await read(page))

  // 6. A script that asks the browser itself gets a document; the router's API does not.
  await Promise.all([page.waitForEvent("load"), press(page, "#via-navigation")])
  await settled(page, "Orbit")
  const navigated = await read(page)
  await page.evaluate(() => (window.__sameDocument = true))
  await Promise.all([page.waitForEvent("load"), press(page, "#via-location")])
  await settled(page, "Prism")
  const located = await read(page)
  check("navigation.navigate and location.href load a new document", !navigated.marker && !located.marker, {
    navigated,
    located,
  })
  await page.evaluate(() => (window.__sameDocument = true))
  await press(page, "#via-router")
  await until(page, () => document.querySelector("#navigate-result").textContent.includes("Committed"))
  const routed = await read(page)
  check("router.navigate reuses the current document", routed.path === ATLAS && routed.marker, routed)

  // 7. An action: a POST form with an intent. Shown at once, sent to the server, and
  // the URL and the history stay as they are.
  const beforePost = await read(page)
  await press(page, "button[value=favorite]")
  await page.waitForTimeout(60)
  const optimistic = await page.evaluate(() => ({
    favorite: document.querySelector(".detail-meta").textContent.includes("Yes"),
    status: document.querySelector(".source-status[data-for=heart]")?.textContent,
    other: document.querySelector(".source-status[data-for=toggle]")?.textContent,
    shared: [...document.querySelectorAll("#view .action-status:not(.source-status)")]
      .map((node) => node.textContent)
      .join(""),
  }))
  check(
    "an optimistic update appears while the server saves the change",
    optimistic.favorite && optimistic.status === "Saving…",
    optimistic,
  )
  check("only the submitting button shows “Saving…”", optimistic.other === "" && optimistic.shared === "", optimistic)
  await until(page, () => document.querySelector(".source-status[data-for=heart]")?.textContent === "")
  const afterPost = await read(page)
  const saved = await (await page.request.get(BASE + `/api/projects/${ATLAS.split("/").pop()}`)).json()
  check(
    "the server saves the change and the URL and history stay intact",
    saved.favorite === true &&
      afterPost.path === beforePost.path &&
      afterPost.entries === beforePost.entries &&
      afterPost.marker,
    { saved: saved.favorite, before: beforePost, after: afterPost },
  )

  // 7a. A change the server refuses is taken back, and the view says why.
  await choose(page, "action")
  await press(page, "button[value=favorite]")
  await until(page, () => document.querySelector(".source-status[data-for=heart][data-error]") !== null)
  const refused = await page.evaluate(() => ({
    favorite: document.querySelector(".detail-meta").textContent.includes("Yes"),
    message: document.querySelector(".source-status[data-for=heart]").textContent,
    other: document.querySelector(".source-status[data-for=toggle]").textContent,
  }))
  check(
    "a rejected action rolls back the change and displays the typed error",
    refused.favorite && refused.message.includes("rejected") && refused.other === "",
    refused,
  )

  // 7c. Two buttons of one intent: the router knows which sent it (sourceElement),
  // and each says how its own submission goes.
  await page.evaluate(() => {
    window.__marks = []
    const name = (node) => (node instanceof HTMLFormElement ? "form" : node.className)
    new MutationObserver((records) => {
      for (const record of records)
        window.__marks.push([name(record.target), record.target.getAttribute("data-router-action")])
    }).observe(document.querySelector("#view"), {
      attributes: true,
      attributeFilter: ["data-router-action"],
      subtree: true,
    })
  })
  const marked = (page, who, value) =>
    until(page, ([who, value]) => window.__marks.some(([n, v]) => n.includes(who) && v === value), [who, value])
  const quiet = (page) => until(page, () => document.querySelector("#view [data-router-action=pending]") === null)
  await choose(page, "action")
  await press(page, ".favorite-heart")
  await until(page, () => document.querySelector(".favorite-heart")?.dataset.routerAction === "failed")
  await press(page, ".favorite-toggle")
  await marked(page, "favorite-toggle", "pending")
  const whileToggle = await page.evaluate(() => ({
    toggle: document.querySelector(".source-status[data-for=toggle]").textContent,
    heart: document.querySelector(".source-status[data-for=heart]").textContent,
  }))
  check(
    "the text button shows “Saving…” while the heart retains its error",
    whileToggle.toggle === "Saving…" && whileToggle.heart !== "Saving…" && whileToggle.heart.includes("rejected"),
    whileToggle,
  )
  await quiet(page)
  const apart = await page.evaluate(() => {
    const heart = document.querySelector(".favorite-heart")
    const toggle = document.querySelector(".favorite-toggle")
    return {
      heart: heart.dataset.routerAction ?? null,
      heartRetry: !document.querySelector(".source-retry[data-for=heart]").hidden,
      toggle: toggle.dataset.routerAction ?? null,
      toggleRetry: !document.querySelector(".source-retry[data-for=toggle]").hidden,
      toggleBusy: toggle.getAttribute("aria-busy"),
    }
  })
  check(
    "two buttons with the same intent track success and failure separately",
    apart.heart === "failed" &&
      apart.heartRetry &&
      apart.toggle === null &&
      !apart.toggleRetry &&
      apart.toggleBusy === null,
    apart,
  )
  // Its retry sends the form again with the same button.
  await page.evaluate(() => (window.__marks = []))
  await press(page, ".source-retry[data-for=heart]")
  await marked(page, "favorite-heart", "pending")
  await quiet(page)
  const retried = await page.evaluate(() => ({
    heart: document.querySelector(".favorite-heart").dataset.routerAction ?? null,
    toggleTouched: window.__marks.some(([n]) => n.includes("favorite-toggle")),
  }))
  check(
    "retrying with form.requestSubmit updates only the original button",
    retried.heart === null && !retried.toggleTouched,
    retried,
  )
  // Enter in the note: the form's default button sent it.
  await page.evaluate(() => (window.__marks = []))
  // Focused from the page: Playwright's own focus waits for the cancelled navigations.
  await page.evaluate(() => document.querySelector("input[name=note]").focus())
  await page.keyboard.press("Enter")
  await marked(page, "favorite-heart", "pending")
  await quiet(page)
  check(
    "pressing Enter submits with the default button",
    await page.evaluate(() => !window.__marks.some(([n]) => n.includes("favorite-toggle"))),
    null,
  )
  // requestSubmit(button), and requestSubmit() with no button: the form sent it.
  await page.evaluate(() => (window.__marks = []))
  await page.evaluate(() =>
    document.querySelector(".favorite-form").requestSubmit(document.querySelector(".favorite-toggle")),
  )
  await marked(page, "favorite-toggle", "pending")
  await quiet(page)
  await page.evaluate(() => (window.__marks = []))
  await page.evaluate(() => document.querySelector(".favorite-form").requestSubmit())
  await marked(page, "form", "pending")
  await quiet(page)
  const byForm = await page.evaluate(() => ({
    buttons: window.__marks.some(([n]) => n.includes("favorite-")),
    form: document.querySelector(".favorite-form").dataset.routerAction ?? null,
  }))
  check(
    "requestSubmit(button) uses the button as the source and requestSubmit() uses the form",
    !byForm.buttons && byForm.form === null,
    byForm,
  )

  // 7b. A link to the address on screen does not add an entry either.
  await page.evaluate((href) => Object.assign(document.createElement("a"), { href }).click(), ATLAS)
  await page.waitForTimeout(400)
  check(
    "navigating to the current URL keeps a single history entry",
    (await read(page)).entries === afterPost.entries,
    await read(page),
  )

  // 8. A GET form.
  await page.goto(BASE + "/")
  await settled(page, "Projects")
  await page.evaluate(() => (window.__sameDocument = true))
  await page.$eval("input[name=q]", (input) => {
    input.value = "orb"
    input.form.requestSubmit()
  })
  await until(page, () => location.search === "?q=orb" && document.querySelectorAll(".project-card").length === 1)
  check("submitting a GET form navigates within the same document", (await read(page)).marker, await read(page))

  // 8b. An immediate commit: the URL moves at once, the loading view shows, then the data.
  await press(page, "a[href='/activity']")
  await page.waitForTimeout(150)
  const immediate = await read(page)
  check(
    "immediate commit updates the URL and shows the loading view",
    immediate.path === "/activity" &&
      immediate.h1 === "Activity" &&
      (await page.evaluate(() => !!document.querySelector(".skeleton"))),
    immediate,
  )
  await until(page, () => document.querySelectorAll(".activity-list li").length === 3)
  check("data replaces the loading view in place", true, null)

  // 8c. A layout and its children: moving between them leaves the layout in place,
  // and a change to the key they share reaches the layout's head at once.
  await page.goto(BASE + ORBIT)
  await settled(page, "Orbit")
  await page.fill("textarea[name=draft]", "draft")
  await page.evaluate(() => {
    document.querySelector(".detail-hero").dataset.mark = "same"
  })
  await press(page, "a[data-router-link=tab-edit]")
  await until(page, () => document.querySelector("input[name=title]") !== null)
  const stayed = await page.evaluate(() => ({
    same: document.querySelector(".detail-hero")?.dataset.mark === "same",
    draft: document.querySelector("textarea[name=draft]")?.value,
    tab: document.querySelector(".tab[aria-current]")?.textContent,
  }))
  check(
    "switching child routes keeps the layout mounted and preserves its local state",
    stayed.same && stayed.draft === "draft" && stayed.tab === "Edit title",
    stayed,
  )
  await page.$eval("input[name=title]", (input) => {
    input.value = "Orbit II"
    input.form.requestSubmit(input.form.querySelector("button[value=rename]"))
  })
  await settled(page, "Orbit II")
  check(
    "renaming a project updates the layout heading in place",
    await page.evaluate(() => document.querySelector(".detail-hero")?.dataset.mark === "same"),
    null,
  )
  await goBack(page)
  await until(page, () => document.querySelector("[data-section=notes]") !== null)
  const backed = await read(page)
  check(
    "Back to Details shows the updated title from the shared cache key",
    backed.path === ORBIT && backed.h1 === "Orbit II",
    backed,
  )

  // 8d. The catalog's list answers to "projects", which renaming made old: it loads
  // again before it is drawn, with the new title.
  // If the list is drawn before the server has answered, the change, once made, loads
  // it again where it stands.
  await press(page, ".back-link")
  await settled(page, "Projects")
  await until(page, () =>
    [...document.querySelectorAll(".project-title")].some((title) => title.textContent === "Orbit II"),
  )
  check("invalidation refreshes the title in the catalog", true, null)

  // 9. Entered by its address with nothing kept: the route's skeleton, then the data.
  // (The tab's sessionStorage, where the store keeps what it holds, is emptied first.)
  await page.evaluate(() => {
    // The store's, any session's (adeptus:…, adeptus.alice:…).
    for (const key of Object.keys(sessionStorage)) if (key.startsWith("adeptus")) sessionStorage.removeItem(key)
  })
  await page.request.post(BASE + "/api/reset")
  await page.goto(BASE + ATLAS, { waitUntil: "commit" })
  await until(
    page,
    () => document.querySelector("#view .skeleton") !== null || document.querySelector("#view h1") !== null,
  )
  check(
    "a cold start from a deep link shows the loading skeleton",
    await page.evaluate(() => document.querySelector("#view .skeleton") !== null),
    await read(page),
  )
  await settled(page, "Atlas")

  // 10. F5 draws what the entry kept at once, and loads it again behind it.
  await press(page, "form.search button")
  await until(page, () => document.querySelector(".detail-meta")?.textContent.includes("Yes"))
  await until(page, () => document.querySelector("[data-section=members] .notes-content")?.dataset.state === "Ready")
  await press(page, "[data-section=members] .notes-title")
  await until(page, () => location.search.includes("members"))
  await page.waitForTimeout(100)
  await page.reload({ waitUntil: "commit" }) // the browser's own reload: a new document, like F5
  await until(
    page,
    () => document.querySelector("#view h1") !== null || document.querySelector("#view .skeleton") !== null,
  )
  const first = await page.evaluate(() => ({
    skeleton: document.querySelector("#view .skeleton") !== null,
    favorite: document.querySelector(".detail-meta")?.textContent,
    members: document.querySelector("[data-section=members] .notes-content")?.dataset.state,
    source: document.querySelector("#source").textContent,
  }))
  check(
    "reload immediately restores the project and resources from history",
    !first.skeleton &&
      first.favorite?.includes("Yes") &&
      first.members === "Ready" &&
      first.source.includes("history entry"),
    first,
  )
  await until(page, () => document.querySelector("#source").textContent === "network")
  const revalidated = await page.evaluate(() => document.querySelector(".detail-meta").textContent)
  check("reload revalidates in the background and confirms the saved change", revalidated.includes("Yes"), revalidated)
  const kept = await page.evaluate(() => document.querySelector("[data-section=members]").hasAttribute("data-open"))
  check("reload restores the open sections from the URL", kept, await page.evaluate(() => location.search))

  await browser.close()
}

// With the store over localStorage, another tab draws what the first one loaded at
// once (the project's query entry and its notes and members, all in the store), and
// loads it again behind it.
async function anotherTab(type) {
  const browser = await type.launch()
  const context = await browser.newContext()
  await context.addInitScript(() => localStorage.setItem("adeptus:storage", "local"))
  const first = await context.newPage()
  await first.goto(BASE + PRISM)
  await settled(first, "Prism")
  await until(first, () => document.querySelector("[data-section=members] .notes-content")?.dataset.state === "Ready")
  const second = await context.newPage()
  await second.goto(BASE + PRISM, { waitUntil: "commit" })
  await until(
    second,
    () => document.querySelector("#view h1") !== null || document.querySelector("#view .skeleton") !== null,
  )
  const seen = await second.evaluate(() => ({
    skeleton: document.querySelector("#view .skeleton") !== null,
    h1: document.querySelector("#view h1")?.textContent,
    source: document.querySelector("#source").textContent,
    members: document.querySelector("[data-section=members] .notes-content")?.dataset.state,
  }))
  console.log(`${type.name()}, shared localStorage across tabs`)
  check(
    "the second tab reuses the first tab’s cached query and resources while revalidating",
    !seen.skeleton && seen.h1 === "Prism" && seen.source.includes("localStorage") && seen.members === "Ready",
    seen,
  )
  await until(second, () => document.querySelector("#source").textContent === "network")
  await browser.close()
}

// Activity goes by its response's Cache-Control (max-age=3, stale-while-revalidate=20):
// fresh, then stale and revalidated with a conditional request that gets a 304.
async function httpFreshness(type) {
  // WebKit's ephemeral contexts bypass the native HTTP cache. Playwright creates
  // a temporary, isolated profile for an empty directory name.
  const context = await type.launchPersistentContext("")
  try {
    await checkHttpFreshness(type, await context.newPage())
  } finally {
    await context.close()
  }
}

async function checkHttpFreshness(type, page) {
  const stats = async () => (await page.request.get(BASE + "/api/stats")).json()
  const source = () => page.evaluate(() => document.querySelector("#source").textContent)
  // Warm the application before the timed window. A cold WebKit load used to
  // push the second request into the feed's next five-second revision.
  await page.goto(BASE + "/")
  await settled(page, "Projects")
  // Start right after the endpoint's content changes (every 5 seconds): the feed is asked
  // for now and revalidated 3.15s later, and both must find the same content. A link
  // asks at once in every engine. Loading the document first took Firefox long enough
  // on a slow machine for the revalidation to meet the next content, and get it in full.
  await new Promise((resolve) => setTimeout(resolve, 5000 - (Date.now() % 5000) + 50))
  await press(page, "a[href='/activity']")
  await until(page, () => document.querySelectorAll(".activity-list li").length === 3)
  const staleAt = Date.now() + 3150
  const first = await stats()
  console.log(`${type.name()}, HTTP cache freshness`)
  await press(page, ".brand")
  await settled(page, "Projects")
  await press(page, "a[href='/activity']")
  await page.waitForTimeout(100)
  check(
    "within max-age the cache serves the data without a request",
    (await source()) === "cache" && (await stats()).full === first.full,
    await source(),
  )
  await press(page, ".brand")
  await settled(page, "Projects")
  await page.waitForTimeout(Math.max(0, staleAt - Date.now()))
  await press(page, "a[href='/activity']")
  await page.waitForTimeout(100)
  check(
    "stale-while-revalidate displays stale data immediately",
    (await source()).includes("revalidating"),
    await source(),
  )
  await until(page, () => document.querySelector("#source").textContent === "network")
  const after = await stats()
  check(
    "conditional revalidation with no-cache and ETag receives a 304",
    after.notModified === first.notModified + 1 && after.full === first.full,
    { first, after },
  )
}

// The session: Alice's inbox, Bob signs in on the same page while her answer is held,
// her answer is let go after: Bob's is what shows, then Back and F5 keep it his.
async function sessionSwitch(type) {
  const browser = await type.launch()
  const page = await browser.newPage()
  await page.goto(BASE + "/")
  await settled(page, "Projects")
  console.log(`${type.name()}, switching from Alice to Bob`)
  const inboxItems = () =>
    page.evaluate(() => [...document.querySelectorAll(".inbox-item")].map((item) => item.textContent))
  // Alice's answer is held: her inbox is still loading when Bob signs in.
  await press(page, "#hold-alice")
  await press(page, "a[href='/inbox']")
  await until(page, () => location.pathname === "/inbox")
  await page.waitForTimeout(300)
  await press(page, "#session-panel [role=radio][data-value=bob]")
  await until(page, () => document.querySelectorAll(".inbox-item").length > 0)
  const shown = await inboxItems()
  check(
    "switching users on the same page shows Bob’s inbox",
    shown.every((item) => item.startsWith("Bob:")),
    shown,
  )
  // Alice's answer arrives now.
  await press(page, "#hold-alice")
  await page.waitForTimeout(1200)
  const after = await inboxItems()
  check(
    "Alice’s late response stays hidden",
    after.every((item) => item.startsWith("Bob:")),
    after,
  )
  await press(page, ".brand")
  await settled(page, "Projects")
  await goBack(page)
  await until(page, () => document.querySelectorAll(".inbox-item").length > 0)
  const back = await inboxItems()
  check(
    "Back restores Bob’s inbox",
    back.every((item) => item.startsWith("Bob:")),
    back,
  )
  await page.reload()
  await until(page, () => document.querySelectorAll(".inbox-item").length > 0)
  const reloaded = await inboxItems()
  check(
    "reload keeps Bob’s inbox",
    reloaded.every((item) => item.startsWith("Bob:")),
    reloaded,
  )
  await browser.close()
}

// The first screen rendered on the server (npm run dev:ssr): the HTML has the project
// drawn and the payload with the query's entry; the client hydrates the cache with it
// and draws the same screen without asking the API for the project again.
const SSR = `http://localhost:${PORT - 1}`
// Parse the response as HTML without executing the application or its streaming scripts.
const serverMarkup = (page, html) =>
  page.evaluate((markup) => {
    const document = new DOMParser().parseFromString(markup, "text/html")
    return {
      payload: JSON.parse(
        document.querySelector('script#router-state[type="application/json"]')?.textContent ?? "null",
      ),
      open: [...document.querySelectorAll("[data-section][data-open]")].map((node) => node.dataset.section),
      patches: [...document.querySelectorAll("template[data-router-patch]")].map((node) => ({
        id: node.dataset.routerPatch,
        rows: node.content.querySelectorAll("li.note-item").length,
      })),
    }
  }, html)
/** The server-rendered app through a server that stops each document before its first
 * late entry until `release` is called: a slow browser has as long as it needs. */
async function heldDocuments() {
  const { promise: released, resolve: release } = Promise.withResolvers()
  const held = createHttpServer(async (request, response) => {
    try {
      const { host: _host, connection: _connection, ...headers } = request.headers
      const answer = await fetch(SSR + request.url, { headers, redirect: "manual" })
      const type = answer.headers.get("content-type") ?? ""
      response.writeHead(answer.status, { "content-type": type })
      const decoder = new TextDecoder()
      for await (const chunk of answer.body ?? []) {
        if (type.startsWith("text/html") && decoder.decode(chunk, { stream: true }).includes("data-router-late"))
          await released
        response.write(chunk)
      }
      response.end()
    } catch (error) {
      response.destroy(error)
    }
  }).listen(0, "localhost")
  await once(held, "listening")
  return {
    origin: `http://localhost:${held.address().port}`,
    release,
    close: () => {
      release()
      held.close()
      held.closeAllConnections()
    },
  }
}
async function serverRendered(type) {
  const browser = await type.launch()
  const page = await browser.newPage()
  await page.request.post(SSR + "/api/reset")
  console.log(`${type.name()}, server-rendered first screen`)
  const html = await (await page.request.get(SSR + ATLAS, { headers: { accept: "text/html" } })).text()
  const view = html.slice(html.indexOf('<main id="view"'), html.indexOf("</main>"))
  const { payload } = await serverMarkup(page, html)
  check(
    "SSR includes the project HTML and the query result in the payload",
    view.includes('<h1 class="view-title">Atlas</h1>') &&
      view.includes("Editorial design") &&
      payload?.rendered === true &&
      payload?.status === 200 &&
      payload?.entries?.length === 1 &&
      payload.entries[0].query === "demo/ProjectById" &&
      payload.entries[0].result._tag === "Success",
    {
      view: view.slice(0, 200),
      payload: payload && { ...payload, entries: payload.entries?.map((entry) => entry.key) },
    },
  )
  // Streamed: the first chunk has the project drawn and its notes and members pending;
  // they follow in the same response, as late entries, once the server has them.
  const streamed = await fetch(SSR + ATLAS, { headers: { accept: "text/html" } })
  const reader = streamed.body.getReader()
  const decoder = new TextDecoder()
  const firstChunk = decoder.decode((await reader.read()).value)
  const { payload: firstPayload } = await serverMarkup(page, firstChunk)
  let restChunks = ""
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read())
    restChunks += decoder.decode(chunk.value)
  const { patches } = await serverMarkup(page, firstChunk + restChunks)
  check(
    "SSR streams the project first, then notes and team members in the same response",
    firstChunk.includes('<h1 class="view-title">Atlas</h1>') &&
      !firstChunk.includes("data-router-late") &&
      firstPayload?.pending
        ?.map((one) => one.query)
        .sort()
        .join() === "demo/MembersOf,demo/NotesOf" &&
      (restChunks.match(/data-router-late/g) ?? []).length === 2 &&
      restChunks.trimEnd().endsWith("</html>") &&
      patches.length === 2 &&
      new Set(patches.map((patch) => patch.id)).size === 2 &&
      patches.every((patch) => patch.rows > 0),
    { pending: firstPayload?.pending, patches },
  )
  const asked = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith("/api/projects")) asked.push({ method: request.method(), path })
  })
  const openHtml = await (
    await page.request.get(SSR + ATLAS + "?open=members", { headers: { accept: "text/html" } })
  ).text()
  const { open } = await serverMarkup(page, openHtml)
  check("SSR opens the team section for ?open=members", open.length === 1 && open[0] === "members", open)
  await page.goto(SSR + ATLAS, { waitUntil: "commit" })
  // The server's HTML first: the title is there before the client runs.
  await until(page, () => document.querySelector("#view h1") !== null)
  const before = await page.evaluate(() => ({
    h1: document.querySelector("#view h1").textContent,
    skeleton: !!document.querySelector("#view .skeleton"),
  }))
  await until(page, () => document.querySelector("#view")?.dataset.route === "project")
  const after = await page.evaluate(() => ({
    h1: document.querySelector("#view h1")?.textContent,
    skeleton: !!document.querySelector("#view .skeleton"),
    source: document.querySelector("#source").textContent,
  }))
  check(
    "hydration keeps the project visible without a loading skeleton",
    before.h1 === "Atlas" && !before.skeleton && after.h1 === "Atlas" && !after.skeleton && after.source === "cache",
    { before, after },
  )
  await page.waitForTimeout(1500)
  check("hydration reuses the server’s project data", asked.length === 0, asked)
  // The notes and members came in the response: drawn without the client asking.
  await until(page, () => document.querySelector("[data-section=members] .notes-content")?.dataset.state === "Ready")
  check("the SSR stream supplies notes and team members", true, null)

  const beforeReload = asked.length
  await page.reload()
  await until(
    page,
    () =>
      document.querySelector("#view")?.dataset.route === "project" &&
      document.querySelector("[data-section=members] .notes-content")?.dataset.state === "Ready",
  )
  const reloadedProject = asked
    .slice(beforeReload)
    .filter(({ method, path }) => method === "GET" && path === "/api" + ATLAS)
  check(
    "reload hydrates the new document without refetching the project",
    reloadedProject.length === 0,
    reloadedProject,
  )

  // Interactive before the last chunk: the app has started and a link navigates while
  // the response is still open (its notes and members are still on their way).
  const early = await browser.newPage()
  const documents = await heldDocuments()
  // Vite's client reports its own failed reports without end when it has no socket.
  await early.routeWebSocket(/token=/, () => {})
  try {
    await early.goto(documents.origin + ATLAS, { waitUntil: "commit" })
    await until(early, () => document.querySelector("#view")?.dataset.route === "project")
    await press(early, ".back-link")
    await until(early, () => document.querySelector("#view h1")?.textContent === "Projects")
    const open = await early.evaluate(() => self.__adeptusLate?.ended === false)
    documents.release()
    await until(early, () => self.__adeptusLate?.ended === true)
    const after = await early.evaluate(() => document.querySelector("#view h1")?.textContent)
    check("navigation works before the final SSR chunk arrives", open && after === "Projects", { open, after })
  } finally {
    documents.close()
    await early.close()
  }
  // And from there it is the client's router: an action goes to the API as always.
  const beforeAction = asked.length
  await press(page, ".favorite-heart")
  await until(page, () => document.querySelector(".detail-meta")?.textContent.includes("Yes"))
  // The change (a POST) and the screen's refresh after it (a GET of the project).
  for (let i = 0; i < 100 && asked.length < beforeAction + 2; i++) await page.waitForTimeout(50)
  const actionRequests = asked.slice(beforeAction)
  check(
    "the action and revalidation use the API after hydration",
    actionRequests.length === 2 &&
      actionRequests[0].method === "POST" &&
      actionRequests[0].path === "/api" + ATLAS + "/favorite" &&
      actionRequests[1].method === "GET" &&
      actionRequests[1].path === "/api" + ATLAS,
    actionRequests,
  )

  // A query built from two others: "Owner" is drawn on the server from the
  // project and its owner, and only that query's entry crosses; the client draws it
  // without asking for it again.
  const ownerHtml = await (await page.request.get(SSR + ATLAS + "/owner", { headers: { accept: "text/html" } })).text()
  const { payload: ownerPayload } = await serverMarkup(page, ownerHtml)
  check(
    "SSR renders the owner and ships the public result of the composite query",
    ownerHtml.includes('<p class="owner-name">Lucía Ferrer</p>') &&
      ownerPayload?.rendered === true &&
      ownerPayload.entries.some(
        (entry) => entry.query === "demo/ProjectWithOwner" && entry.result.value?.name === "Lucía Ferrer",
      ) &&
      !ownerHtml.includes("lucia@studio.example"),
    ownerPayload && ownerPayload.entries?.map((entry) => entry.query),
  )
  const owner = await browser.newPage()
  const ownerAsked = []
  owner.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) ownerAsked.push(request.url())
  })
  await owner.goto(SSR + ATLAS + "/owner", { waitUntil: "commit" })
  await until(owner, () => document.querySelector("#view")?.dataset.route === "project-owner")
  await owner.waitForTimeout(1500)
  const ownerShown = await owner.evaluate(() => ({
    name: document.querySelector(".owner-name")?.textContent,
    skeleton: !!document.querySelector("#view .skeleton"),
  }))
  check(
    "hydration reuses the result of the composite query",
    ownerShown.name === "Lucía Ferrer" && !ownerShown.skeleton && ownerAsked.length === 0,
    { ownerShown, ownerAsked },
  )
  await owner.close()

  // A project the catalog does not have: the server draws its error view with a 404,
  // and ships the failure; the client draws it without asking the API again.
  const MISSING = "/projects/00000000-0000-4000-8000-000000000000"
  const missingResponse = await page.request.get(SSR + MISSING, { headers: { accept: "text/html" } })
  const missingHtml = await missingResponse.text()
  const { payload: missingPayload } = await serverMarkup(page, missingHtml)
  check(
    "SSR returns a 404 with an error view and a typed failure in the payload",
    missingResponse.status() === 404 &&
      missingPayload?.screen === "Failed" &&
      missingPayload?.rendered === true &&
      missingPayload.entries.some(
        (entry) => entry.result._tag === "Failure" && entry.result.error?._tag === "ProjectFailure",
      ),
    { status: missingResponse.status(), entries: missingPayload?.entries?.map((entry) => entry.result._tag) },
  )
  const missing = await browser.newPage()
  const missingAsked = []
  missing.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/projects")) missingAsked.push(request.url())
  })
  await missing.goto(SSR + MISSING, { waitUntil: "commit" })
  await until(
    missing,
    () =>
      document.querySelector("#view")?.dataset.route === "project-layout" ||
      document.querySelector("#view [role=alert], #view .error-screen") !== null,
  )
  await missing.waitForTimeout(1500)
  check("hydration displays the server error without refetching", missingAsked.length === 0, missingAsked)
  await missing.close()
  await browser.close()
}

const ssr = await startSsr(PORT - 1)

try {
  for (const type of engines) await serverRendered(type)
  for (const type of engines) {
    for (const mode of ["native", "emulated"]) await scenario(type, mode)
    await anotherTab(type)
    await sessionSwitch(type)
    await httpFreshness(type)
  }
} finally {
  await server.close()
  await ssr.close()
}
console.log(failures ? `\n${failures} checks failed` : "\nAll checks passed")
process.exit(failures ? 1 : 0)
