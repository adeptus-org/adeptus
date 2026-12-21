import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { chromium, firefox, webkit } from "playwright"
import { createServer } from "vite"
import { setTimeout as pause } from "node:timers/promises"

const A = "/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d"
const B = "/projects/62f6c459-e617-40b8-8506-e77225feae2b"
let server, browser, base
const engine = process.env.ENGINE || "chromium"
const mode = process.env.MODE || "native"
before(async () => {
  // node --test runs this custom transform beside the browser fixture's Vite.
  // Optimizers with different plugin hashes replace one another's cache.
  server = await createServer({
    cacheDir: "node_modules/.vite-review-navigation",
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    plugins: [
      {
        name: "navigation-review-public-api",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/src/playground/panel.ts")) return
          // A renderer gives back what its drawing failed with (a Result): the page's
          // drawer below is plain code that throws, as a broken view would.
          return (
            'import { Exit as ProbeExit, Result as ProbeResult, Scope as ProbeScope } from "effect"\n' +
            code.replace(
              "const router = yield* AppRouter",
              `const router = yield* AppRouter
        const probeDrawing = yield* AppRouter.Drawing
        window.navProbe = {
          state: () => probeDrawing.snapshot(),
          subscribe: probeDrawing.subscribe,
          subscribeRenderer: draw => probeDrawing.subscribeRenderer(state => ProbeResult.try(() => draw(state))),
          run: url => Effect.runPromise(router.navigate(url).pipe(Effect.match({
             onFailure: e => ({ outcome: e._tag, reason: e.reason }), onSuccess: v => ({ outcome: v._tag, href: v.href })
          }))),
          // Refuses every navigation it is asked about, and says each, until let go.
          block: () => {
            const asked = window.blockAsked = []
            const scope = Effect.runSync(ProbeScope.make())
            Effect.runSync(ProbeScope.provide(router.block(attempt => {
              asked.push(attempt._tag === 'Navigate' ? attempt.kind + ' ' + attempt.url.pathname : attempt._tag)
              return true
            }), scope))
            return () => Effect.runFork(ProbeScope.close(scope, ProbeExit.void))
          }
        }`,
            )
          )
        },
      },
    ],
  })
  await server.listen()
  base = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await { chromium, firefox, webkit }[engine].launch()
})
after(async () => {
  await browser?.close()
  await server?.close()
})
async function pageFor(t, path = "/", beforeOpen) {
  const page = await browser.newPage({ reducedMotion: "reduce" })
  t.after(() => page.close())
  const history = []
  await page.addInitScript((mode) => {
    localStorage.setItem("adeptus:commit", mode)
    localStorage.setItem("adeptus:storage", "memory")
  }, mode)
  if (beforeOpen) await beforeOpen(page)
  await page.goto(base + path, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.navProbe)
  assert.equal(await page.evaluate(() => document.querySelector("#mode").textContent), mode)
  return page
}
const state = (page) =>
  page.evaluate(() => ({
    path: location.pathname,
    hash: location.hash,
    screen: navProbe.state().screen.href,
    tag: navProbe.state().screen._tag,
    pending: navProbe.state().pending,
    link: navProbe.state().linkFailure?.key,
    results: window.navResults,
  }))
const begin = (page, url) =>
  page.evaluate((url) => {
    window.navResults ||= {}
    navProbe.run(url).then((result) => {
      navResults[url] = result
    })
  }, url)
const waitReady = (page) => page.waitForFunction(() => navProbe.state().screen._tag === "Ready")
const waitPending = (page, href) => page.waitForFunction((href) => navProbe.state().pending?.href === href, href)

test("cold initial load cannot replace a later committed screen", async (t) => {
  let release
  const gate = new Promise((r) => {
    release = r
  })
  t.after(() => release())
  const p = await pageFor(t, A, (p) =>
    p.route("**/api/projects/" + A.split("/").pop(), async (route) => {
      await gate
      await route.continue().catch(() => {})
    }),
  )
  await begin(p, "/projects/abc")
  await p.waitForFunction(() => window.navResults["/projects/abc"]?.outcome === "Committed")
  release()
  await pause(1500)
  const actual = await state(p)
  assert.equal(actual.screen, actual.path, JSON.stringify(actual))
})

test("programmatic fragment navigation returns an outcome", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  await begin(p, "#catalog")
  await p.waitForFunction(() => location.hash === "#catalog")
  await pause(120)
  assert.ok((await state(p)).results?.["#catalog"], JSON.stringify(await state(p)))
})

test("latest click after a fragment jump wins over an older pending project", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  await begin(p, A)
  await waitPending(p, A)
  await p.evaluate((B) => {
    location.hash = "catalog"
    navProbe.run(B).then((outcome) => (window.navResults[B] = outcome))
  }, B)
  await pause(1700)
  const actual = await state(p)
  assert.equal(actual.path, B, JSON.stringify(actual))
  assert.equal(actual.results[B]?.outcome, "Committed", JSON.stringify(actual))
  assert.equal(actual.results[A]?.outcome, "NavigationAborted", JSON.stringify(actual))
})

test("a slower full-document navigation supersedes a pending SPA load", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  let release, request
  const gate = new Promise((r) => {
    release = r
  })
  const requested = new Promise((r) => {
    request = r
  })
  await p.route("**/unclaimed.html", async (route) => {
    request()
    await gate
    await route.fulfill({ contentType: "text/html", body: "<h1>new document</h1>" }).catch(() => {})
  })
  await begin(p, A)
  await waitPending(p, A)
  await p.evaluate(() => {
    const a = document.createElement("a")
    a.href = "/unclaimed.html"
    a.textContent = "Aux"
    document.body.append(a)
    a.click()
  })
  await requested
  await pause(1350)
  release()
  await pause(350)
  assert.equal(new URL(p.url()).pathname, "/unclaimed.html")
})

test("anchor while waiting preserves the identity of the source link on failure", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  await p.evaluate(() => document.querySelector("#scenario-panel [role=radio][data-value=origin]").click())
  await p.evaluate(() => document.querySelector("[data-project=prisma] a").click())
  await waitPending(p, B)
  const key = (await state(p)).pending.key
  assert.ok(key)
  await p.evaluate(() => {
    location.hash = "catalog"
  })
  await pause(1600)
  const actual = await state(p)
  assert.equal(actual.link, key, JSON.stringify(actual))
})

test("local fragment leaves the in-flight request and original keyed link intact", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  const requests = []
  const failed = []
  const endpoint = "/api/projects/" + B.split("/").pop()
  p.on("request", (req) => {
    if (new URL(req.url()).pathname === endpoint) requests.push(req.url())
  })
  p.on("requestfailed", (req) => {
    if (new URL(req.url()).pathname === endpoint) failed.push(req.failure())
  })
  await p.route("**" + endpoint + "*", async (req) => {
    await pause(900)
    await req
      .fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ presentation: "origin", message: "Permanent source error" }),
      })
      .catch(() => {})
  })
  await p.evaluate(() => document.querySelector("[data-project=prisma] a").click())
  await waitPending(p, B)
  await p.waitForTimeout(120)
  await p.evaluate(() => {
    location.hash = "final"
  })
  await pause(1500)
  const actual = await state(p)
  assert.deepEqual(
    { count: requests.length, key: actual.link },
    { count: 1, key: "catalog-prisma" },
    JSON.stringify({ requests, failed, ...actual }),
  )
})

test("Back supersedes an in-flight project even if the traversed entry differs only by a fragment", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  await p.evaluate(() => {
    location.hash = "final"
  })
  await p.waitForFunction(() => location.hash === "#final")
  await begin(p, A)
  await waitPending(p, A)
  await p.evaluate(() => history.back())
  await pause(1500)
  const actual = await state(p)
  assert.equal(actual.path, "/", JSON.stringify(actual))
  assert.equal(actual.results[A]?.outcome, "NavigationAborted", JSON.stringify(actual))
})

test("a same-origin POST action on the current screen does not restart another pending route loader", async (t) => {
  const p = await pageFor(t, A)
  await waitReady(p)
  const origin = "/api" + A
  const endpoint = "/api" + B
  const requests = []
  const isDestination = (request) => new URL(request.url()).pathname === endpoint
  p.on("request", (request) => {
    if (isDestination(request)) requests.push(request.url())
  })
  // Complete the POST and start its normal refresh of the *current* screen
  // while the other load is still pending. Once B commits, refreshing B is valid.
  const gate = Promise.withResolvers()
  await p.route("**" + endpoint, async (route) => {
    await gate.promise
    await route.continue().catch(() => {})
  })
  try {
    const started = p.waitForRequest(isDestination)
    await begin(p, B)
    await started
    await waitPending(p, B)
    const refresh = p.waitForRequest(
      (request) => new URL(request.url()).pathname === origin && request.method() === "GET",
    )
    await p.evaluate(() => document.querySelector("button[value=favorite]").click())
    await refresh
    assert.equal((await state(p)).path, A)
  } finally {
    gate.resolve()
  }
  await p.waitForFunction((B) => window.navResults[B]?.outcome === "Committed", B)
  assert.equal(requests.length, 1, JSON.stringify({ requests, ...(await state(p)) }))
})

test("a cold initial view respects focus already moved to a test panel", async (t) => {
  const p = await pageFor(t, A)
  const selector = "#scenario-panel [role=radio]"
  await p.evaluate((s) => document.querySelector(s).focus(), selector)
  assert.equal(await p.evaluate((s) => document.activeElement === document.querySelector(s), selector), true)
  await waitReady(p)
  await pause(60)
  assert.equal(
    await p.evaluate((s) => document.activeElement === document.querySelector(s), selector),
    true,
    await p.evaluate(() => document.activeElement?.outerHTML),
  )
})

test("a repeated URL keeps the latest initiating link pending during the request", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  await p.evaluate((A) => {
    const add = () => {
      const link = document.createElement("a")
      link.href = A
      link.dataset.routerLink = "test-second"
      document.body.append(link)
      return link
    }
    document.querySelector("[data-project=atlas] a").click()
    setTimeout(() => add().click(), 100)
  }, A)
  await pause(360)
  const actual = await state(p)
  assert.equal(actual.pending?.key, "test-second", JSON.stringify(actual))
})

test(
  "replaying info observed by another integration still renders the new URL",
  { skip: mode !== "emulated" },
  async (t) => {
    const p = await pageFor(t)
    await waitReady(p)
    await p.evaluate(() =>
      navigation.addEventListener("navigate", (e) => {
        if (e.info?.commit) window.lastNavigationInfo = e.info
      }),
    )
    await begin(p, A)
    await p.waitForFunction((A) => window.navResults[A]?.outcome === "Committed" && !!window.lastNavigationInfo, A)
    // Adapted: in emulated mode every navigation the router claims is cancelled and made
    // again, so the browser's own promise for it rejects; what matters is what is drawn.
    // Both of the browser's promises are observed: an unobserved rejection would be noise
    // that hides a new one.
    await p.evaluate((B) => {
      const move = navigation.navigate(B, { info: window.lastNavigationInfo })
      return Promise.allSettled([move.committed, move.finished]).then(() => {})
    }, B)
    await pause(1250)
    const actual = await state(p)
    assert.equal(actual.screen, actual.path, JSON.stringify(actual))
  },
)

test("a queued view-transition update cannot clear the next navigation pending state", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  await p.emulateMedia({ reducedMotion: "no-preference" })
  const supported = await p.evaluate(() => typeof document.startViewTransition === "function")
  if (!supported) {
    t.skip()
    return
  }
  await p.evaluate(
    ({ A, B }) => {
      window.navResults = {}
      window.navTrace = []
      navProbe.subscribe((s) =>
        window.navTrace.push({ t: performance.now(), href: s.screen.href, pending: s.pending?.href }),
      )
      navigation.addEventListener("currententrychange", function atCommit(e) {
        if (e.navigationType === "push" && location.pathname === A) {
          navigation.removeEventListener("currententrychange", atCommit)
          window.atFirstCommit = { screen: navProbe.state().screen.href, path: location.pathname }
          queueMicrotask(() => navProbe.run(B).then((result) => (navResults[B] = result)))
        }
      })
      navProbe.run(A).then((result) => (navResults[A] = result))
    },
    { A, B },
  )
  await p.waitForFunction(() => !!window.atFirstCommit)
  await pause(220)
  const actual = await state(p)
  const evidence = await p.evaluate(() => ({
    first: window.atFirstCommit,
    trace: window.navTrace,
    vt: !!document.querySelector("style[data-adeptus-motion]"),
  }))
  assert.ok(evidence.vt, "The real document transition was not enabled")
  assert.equal(actual.pending?.href, B, JSON.stringify({ actual, ...evidence }))
  await p.waitForFunction((B) => navProbe.state().screen.href === B, B)
})

test("each button of one intent is its own run, keyed by the element that submitted it", async (t) => {
  const p = await pageFor(t, A)
  await waitReady(p)
  await p.waitForFunction(() => !!document.querySelector(".favorite-heart"))
  const runs = await p.evaluate(async () => {
    const heart = document.querySelector(".favorite-heart"),
      toggle = document.querySelector(".favorite-toggle"),
      form = heart.form
    // One task each: the browser plans one form navigation per task, the last.
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
    heart.click()
    await tick()
    toggle.click()
    await tick()
    form.requestSubmit()
    const sources = () =>
      navProbe
        .state()
        .runs.map((run) =>
          run.source === heart ? "heart" : run.source === toggle ? "toggle" : run.source === form ? "form" : "other",
        )
    // The router hears each submission in its navigate event, and runs it in a fiber.
    const settled = () =>
      navProbe.state().runs.length === 3 && navProbe.state().runs.every((run) => run.status !== "pending")
    let during = []
    for (let i = 0; i < 200 && !settled(); i++) {
      if (navProbe.state().runs.length === 3 && !during.length) during = sources()
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return {
      during: during.length ? during : sources(),
      after: navProbe.state().runs.map((run) => run.status),
      ids: new Set(navProbe.state().runs.map((run) => run.id)).size,
    }
  })
  assert.deepEqual(runs.during, ["heart", "toggle", "form"], JSON.stringify(runs))
  assert.equal(runs.ids, 3, JSON.stringify(runs))
  assert.deepEqual(runs.after, ["done", "done", "done"], JSON.stringify(runs))
})

test("a browser veto settles the public navigate operation", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  // A second integration can cancel after the router called intercept. In
  // emulated mode this also vetoes its second, committing event.
  const outcome = await p.evaluate(async (href) => {
    navigation.addEventListener("navigate", (event) => {
      if (new URL(event.destination.url).pathname === href || event.hashChange) event.preventDefault()
    })
    return navProbe.run(href)
  }, A)
  assert.equal(outcome.outcome, "NavigationAborted")
  assert.equal((await state(p)).path, "/")
  assert.equal((await p.evaluate(() => navProbe.run("#cancelled"))).outcome, "NavigationAborted")
  assert.equal((await state(p)).hash, "")
})

test("a local fragment preserves a pending POST, its source and its running guard", async (t) => {
  const p = await browser.newPage()
  t.after(() => p.close())
  await p.route("**/__navigationFixture?*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<form method="post" action="/__postTarget"><button name="color" value="green">Send</button></form><div id="notes"></div><script type="module" src="/scripts/review/navigation-fixture.mjs"></script>',
    }),
  )
  await p.goto(base + "/__navigationFixture?mode=" + mode)
  await p.waitForFunction(() => !!window.postProbe)
  await p.evaluate(() => document.forms[0].requestSubmit(document.querySelector("button")))
  await p.waitForFunction(() => postProbe.guarded === 1)
  await p.evaluate(() => {
    location.hash = "notes"
  })
  await p.waitForFunction(() => location.hash === "#notes")
  if (mode === "native") await p.waitForFunction(() => postProbe.requests >= 2)
  await p.evaluate(() => postProbe.release())
  await p.waitForFunction(() => postProbe.screen === "/__postTarget")
  const result = await p.evaluate(() => ({
    body: postProbe.body,
    guarded: postProbe.guarded,
    source: postProbe.sourcePreserved,
  }))
  assert.deepEqual(result, { body: "green", guarded: 1, source: true })
})

test("a rejected view-transition update fails the commit and publishes its error screen", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  await p.emulateMedia({ reducedMotion: "no-preference" })
  const result = await p.evaluate(async (href) => {
    const transition = document.startViewTransition?.bind(document)
    if (!transition) return { supported: false }
    let updates = 0
    document.startViewTransition = (options) => {
      updates++
      return transition(options)
    }
    const stop = navProbe.subscribeRenderer((state) => {
      if (state.screen._tag === "Ready" && state.screen.href === href) throw new Error("broken destination view")
    })
    try {
      const outcome = await navProbe.run(href).then(
        () => "success",
        (error) => String(error),
      )
      return {
        supported: true,
        updates,
        outcome,
        tag: navProbe.state().screen._tag,
        href: navProbe.state().screen.href,
      }
    } finally {
      stop()
      document.startViewTransition = transition
    }
  }, A)
  if (!result.supported) {
    t.skip("browser lacks View Transitions")
    return
  }
  assert.ok(result.updates > 0, "the browser ran the transition")
  assert.match(result.outcome, /broken destination view/)
  assert.equal(result.tag, "Failed")
  assert.equal(result.href, A)
})

test("changing session aborts a submitted form and clears its optimistic state", async (t) => {
  const page = await pageFor(t, A)
  await waitReady(page)
  await page.evaluate(() => {
    const fetchRequest = window.fetch.bind(window)
    window.fetch = (url, init) => {
      if (init?.method !== "POST" || !String(url).endsWith("/favorite")) return fetchRequest(url, init)
      window.actionSignal = init.signal
      return new Promise((_, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true })
      })
    }
    document.querySelector(".favorite-heart").click()
  })
  await page.waitForFunction(() => window.actionSignal && navProbe.state().runs.some((run) => run.status === "pending"))
  const before = await page.evaluate(() => navProbe.state().screen.screenId)
  await page.evaluate(() => document.querySelector("#session-panel [role=radio][data-value=bob]").click())
  await page.waitForFunction((oldId) => {
    const { screen } = navProbe.state()
    return actionSignal.aborted && screen._tag === "Ready" && screen.screenId !== oldId
  }, before)
  const state = await page.evaluate(() => {
    const { actions, runs, pending, screen } = navProbe.state()
    return { actions, runs, pending, href: screen.href }
  })
  assert.deepEqual(state, { actions: {}, runs: [], pending: null, href: A })
})

// A blocker keeps what it guards in every engine and commit mode: a pressed link,
// router.navigate, Back and the tab closing (beforeunload) are asked, and refused.
test("a blocker refuses a pressed link, router.navigate and Back, and lets them through once let go", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  assert.equal((await p.evaluate((A) => navProbe.run(A), A)).outcome, "Committed")
  await waitReady(p)
  await p.evaluate(() => {
    window.unblock = navProbe.block()
    const link = document.createElement("a")
    link.id = "blocked-link"
    link.href = "/activity"
    link.textContent = "Activity"
    link.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;background:white"
    document.body.append(link)
  })
  // The reader's own press: the browser puts no prompt of its own in front of it, even
  // one (WebKit) that asks beforeunload before its navigate event. Playwright's click
  // would otherwise wait for a navigation WebKit reports as started.
  const dialogs = []
  p.on("dialog", (dialog) => {
    dialogs.push(dialog.type())
    void dialog.dismiss()
  })
  await p.click("#blocked-link", { noWaitAfter: true })
  await pause(300)
  assert.equal((await state(p)).path, A)
  assert.deepEqual(dialogs, [])
  const refused = await p.evaluate(() => navProbe.run("/activity"))
  assert.deepEqual(refused, { outcome: "NavigationAborted", reason: "blocked" })
  await p.evaluate(() => history.back())
  await pause(300)
  const kept = await state(p)
  assert.equal(kept.path, A, JSON.stringify(kept))
  assert.equal(kept.screen, A, JSON.stringify(kept))
  // Asked by the link's navigation, by router.navigate itself, and by Back.
  assert.deepEqual(await p.evaluate(() => window.blockAsked), ["push /activity", "push /activity", "traverse /"])
  // Let go of, the same link is followed. (After a refused Back, WebKit's own history
  // stands one entry back from the page it shows: its next Back skips an entry. The
  // Navigation API it gives the page says nothing of it, so the router cannot mend it.)
  await p.evaluate(() => window.unblock())
  // From the page: WebKit's automation still counts the refused Back as under way, and
  // Playwright's own click would wait for it.
  await p.evaluate(() => document.querySelector("#blocked-link").click())
  await p.waitForFunction(() => location.pathname === "/activity" && navProbe.state().screen.href === "/activity")
  assert.deepEqual(dialogs, [])
})

test("Back goes through once a blocker that held it is let go", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  assert.equal((await p.evaluate((A) => navProbe.run(A), A)).outcome, "Committed")
  await p.evaluate(() => {
    window.unblock = navProbe.block()
  })
  await p.evaluate(() => window.unblock())
  await p.evaluate(() => history.back())
  await p.waitForFunction(() => location.pathname === "/" && navProbe.state().screen.href === "/")
  assert.deepEqual(await p.evaluate(() => window.blockAsked), [])
})

test("a blocker asks the browser to confirm before the document is left, and only while it is held", async (t) => {
  const p = await pageFor(t)
  await waitReady(p)
  const dialogs = []
  p.on("dialog", (dialog) => {
    dialogs.push(dialog.type())
    void dialog.dismiss()
  })
  // The browser asks only on a page the reader touched: a spot that is no link.
  await p.evaluate(() => {
    const spot = document.createElement("div")
    spot.id = "touched"
    spot.style.cssText = "position:fixed;left:0;top:0;width:12px;height:12px;z-index:2147483647"
    document.body.append(spot)
  })
  await p.click("#touched")
  await p.evaluate(() => {
    window.unblock = navProbe.block()
  })
  // An address typed in the browser: no navigate event, the document is unloaded.
  await p.goto(base + "/activity", { timeout: 3000 }).catch(() => {})
  assert.deepEqual(dialogs, ["beforeunload"])
  assert.deepEqual(await p.evaluate(() => [location.pathname, window.blockAsked]), ["/", ["Unload"]])
  await p.evaluate(() => window.unblock())
  await p.goto(base + "/activity")
  assert.deepEqual(dialogs, ["beforeunload"])
  assert.equal(new URL(p.url()).pathname, "/activity")
})
