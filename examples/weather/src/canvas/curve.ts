import { Effect } from "effect"
import { Page } from "@adeptus/core/web"

export interface CurveCapture {
  readonly temps: ReadonlyArray<number>
  readonly activeIndex: number
}

/**
 * Smooth Catmull-Rom temperature curve rendered on an HTML5 canvas via `Page.ref`.
 * Tracks the active hour selected by `@ui-sdk/core/slider`.
 */
export const tempCurveRef = Page.ref<HTMLCanvasElement, CurveCapture>()(
  (canvas, { temps, activeIndex }) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const ctx = canvas.getContext("2d")
        if (!ctx || temps.length < 2) return () => {}

        const draw = () => {
          const rect = canvas.getBoundingClientRect()
          const width = Math.max(1, Math.floor(rect.width))
          const height = Math.max(1, Math.floor(rect.height))
          const dpr = Math.min(window.devicePixelRatio || 1, 2)
          canvas.width = Math.floor(width * dpr)
          canvas.height = Math.floor(height * dpr)
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, width, height)

          const padX = 12
          const padTop = 18
          const padBottom = 14
          const min = Math.min(...temps)
          const max = Math.max(...temps)
          const span = Math.max(1, max - min)

          const pts = temps.map((t, i) => ({
            x: padX + (i / (temps.length - 1)) * (width - padX * 2),
            y: padTop + (1 - (t - min) / span) * (height - padTop - padBottom),
          }))

          // Subtle horizontal guide lines
          ctx.strokeStyle = "rgba(255, 255, 255, 0.06)"
          ctx.lineWidth = 1
          for (const ratio of [0.25, 0.5, 0.75]) {
            const y = padTop + ratio * (height - padTop - padBottom)
            ctx.beginPath()
            ctx.moveTo(padX, y)
            ctx.lineTo(width - padX, y)
            ctx.stroke()
          }

          // Smooth area fill
          const area = new Path2D()
          area.moveTo(pts[0].x, pts[0].y)
          for (let i = 0; i < pts.length - 1; i++) {
            const xc = (pts[i].x + pts[i + 1].x) / 2
            const yc = (pts[i].y + pts[i + 1].y) / 2
            area.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc)
          }
          const last = pts[pts.length - 1]
          area.lineTo(last.x, last.y)

          const line = new Path2D(area)

          area.lineTo(last.x, height)
          area.lineTo(pts[0].x, height)
          area.closePath()

          const fillGrad = ctx.createLinearGradient(0, padTop, 0, height)
          fillGrad.addColorStop(0, "rgba(255, 255, 255, 0.16)")
          fillGrad.addColorStop(1, "rgba(255, 255, 255, 0)")
          ctx.fillStyle = fillGrad
          ctx.fill(area)

          // Crisp curve stroke
          ctx.strokeStyle = "rgba(255, 255, 255, 0.65)"
          ctx.lineWidth = 2
          ctx.lineCap = "round"
          ctx.stroke(line)

          // Active hour crosshair + glowing node
          const idx = Math.max(0, Math.min(pts.length - 1, activeIndex))
          const cur = pts[idx]

          ctx.strokeStyle = "rgba(255, 255, 255, 0.25)"
          ctx.setLineDash([3, 4])
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(cur.x, cur.y + 8)
          ctx.lineTo(cur.x, height)
          ctx.stroke()
          ctx.setLineDash([])

          // Outer glow
          const glow = ctx.createRadialGradient(cur.x, cur.y, 0, cur.x, cur.y, 16)
          glow.addColorStop(0, "rgba(255, 255, 255, 0.55)")
          glow.addColorStop(1, "rgba(255, 255, 255, 0)")
          ctx.fillStyle = glow
          ctx.beginPath()
          ctx.arc(cur.x, cur.y, 16, 0, Math.PI * 2)
          ctx.fill()

          // Core dot
          ctx.fillStyle = "#ffffff"
          ctx.beginPath()
          ctx.arc(cur.x, cur.y, 4.5, 0, Math.PI * 2)
          ctx.fill()
        }

        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null
        observer?.observe(canvas)
        draw()

        return () => observer?.disconnect()
      }),
      (stop) => Effect.sync(stop),
    ),
)
