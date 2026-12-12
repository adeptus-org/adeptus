export const popoutHtml = `<!doctype html>
<html lang="en" style="background:#0E0F12;color-scheme:dark;">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>Router devtools</title>
  <link rel="icon" href="data:," />
  <style>
    html,body{margin:0;padding:0;height:100%;background:#0E0F12;color:#E8E9ED;color-scheme:dark;overflow:hidden;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}
    .dt-boot{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;gap:10px;color:#666B78;font-size:12px;}
    .dt-boot-dot{width:8px;height:8px;border-radius:50%;background:#8AB4FF;opacity:.75;animation:dt-p 1s ease-in-out infinite alternate;}
    @keyframes dt-p{from{opacity:.35;transform:scale(.85)}to{opacity:1;transform:scale(1)}}
  </style>
</head>
<body style="background:#0E0F12;">
  <div class="dt-boot" aria-hidden="true"><span class="dt-boot-dot"></span><span>Connecting Router devtools…</span></div>
  <script type="module">
    import { Effect, Fiber, Option } from "effect"
    import { Popout, RunViewer } from "effect-router-devtools"
    const params = new URLSearchParams(location.search)
    const mount = () => Option.match(Option.fromNullishOr(params.get("run")), {
      onSome: id => RunViewer.mount(document, id),
      onNone: () => Popout.mountPopout(document, {
        channelName: params.get("channel") || undefined,
        initialTabId: params.get("tab") || undefined,
        onClose: () => window.close(),
      }),
    })
    const fiber = Effect.runFork(
      Effect.scoped(
        Effect.andThen(mount(), Effect.never),
      ),
    )
    window.addEventListener("beforeunload", () => {
      void Effect.runPromise(Fiber.interrupt(fiber))
    }, { once: true })
  </script>
</body>
</html>`
