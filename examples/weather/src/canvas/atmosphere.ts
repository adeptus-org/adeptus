import { Effect } from "effect"
import { Page } from "effect-router/web"
import type { Atmosphere } from "../domain"

export interface AtmosphereCanvasCapture {
  readonly atmosphere: Atmosphere
  readonly windKmh: number
  readonly active: boolean
}

interface Particle {
  x: number
  y: number
  z: number // 0.3..1.0 depth
  vx: number
  vy: number
  size: number
  alpha: number
  phase: number
}

interface Splash {
  x: number
  y: number
  r: number
  maxR: number
  alpha: number
}

interface ShootingStar {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
}

interface Bolt {
  points: ReadonlyArray<readonly [number, number]>
  alpha: number
}

const rand = (min: number, max: number) => min + Math.random() * (max - min)

function createParticles(atmosphere: Atmosphere, w: number, h: number): Array<Particle> {
  const count =
    atmosphere === "snow"
      ? 150
      : atmosphere === "rain"
        ? 170
        : atmosphere === "storm"
          ? 210
          : atmosphere === "clear-night"
            ? 120
            : atmosphere === "clear-day"
              ? 42
              : 24

  return Array.from({ length: count }, () => {
    const z = rand(0.32, 1)
    if (atmosphere === "snow") {
      return {
        x: rand(0, w),
        y: rand(0, h),
        z,
        vx: rand(-0.35, 0.35),
        vy: rand(0.65, 1.9) * z,
        size: rand(1.4, 4.4) * z,
        alpha: rand(0.32, 0.92) * z,
        phase: rand(0, Math.PI * 2),
      }
    }
    if (atmosphere === "rain" || atmosphere === "storm") {
      const boost = atmosphere === "storm" ? 1.3 : 1
      return {
        x: rand(-80, w + 80),
        y: rand(0, h),
        z,
        vx: rand(-2.2, -1.0) * boost,
        vy: rand(12, 22) * z * boost,
        size: rand(12, 26) * z,
        alpha: rand(0.16, 0.52) * z,
        phase: 0,
      }
    }
    if (atmosphere === "clear-night") {
      return {
        x: rand(0, w),
        y: rand(0, h * 0.78),
        z,
        vx: 0,
        vy: 0,
        size: rand(0.7, 2.2) * z,
        alpha: rand(0.25, 0.95),
        phase: rand(0, Math.PI * 2),
      }
    }
    if (atmosphere === "clear-day") {
      return {
        x: rand(0, w),
        y: rand(0, h),
        z,
        vx: rand(0.08, 0.28) * z,
        vy: rand(-0.18, 0.14),
        size: rand(1.5, 4.5) * z,
        alpha: rand(0.08, 0.32),
        phase: rand(0, Math.PI * 2),
      }
    }
    // cloudy / fog
    return {
      x: rand(-200, w + 200),
      y: rand(0, h * 0.85),
      z,
      vx: rand(0.14, 0.42) * z,
      vy: rand(-0.04, 0.04),
      size: rand(120, 280) * z,
      alpha: atmosphere === "fog" ? rand(0.05, 0.12) : rand(0.04, 0.09),
      phase: rand(0, Math.PI * 2),
    }
  })
}

function makeLightningBolt(w: number, h: number): Bolt {
  const points: Array<readonly [number, number]> = []
  let x = rand(w * 0.18, w * 0.82)
  let y = 0
  points.push([x, y])
  const steps = 11
  for (let i = 1; i <= steps; i++) {
    x += rand(-46, 46)
    y = (h * 0.72 * i) / steps
    points.push([x, y])
  }
  return { points, alpha: 0.95 }
}

/**
 * Full-viewport 60fps atmospheric particle physics engine mounted via `Page.ref`.
 * Cleans up its `requestAnimationFrame` loop and `ResizeObserver` automatically
 * when the element unmounts or its Effect `Scope` closes.
 */
export const atmosphereCanvasRef = Page.ref<HTMLCanvasElement, AtmosphereCanvasCapture>()(
  (canvas, capture) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const ctx = canvas.getContext("2d")
        if (!ctx) return () => {}

        let width = 0
        let height = 0
        let dpr = Math.min(window.devicePixelRatio || 1, 2)
        let particles: Array<Particle> = []
        const splashes: Array<Splash> = []
        let shootingStar: ShootingStar | null = null
        let bolt: Bolt | null = null
        let flashAlpha = 0
        let rafId = 0
        let frame = 0
        let running = true

        const resize = () => {
          const rect = canvas.getBoundingClientRect()
          width = Math.max(1, Math.floor(rect.width))
          height = Math.max(1, Math.floor(rect.height))
          dpr = Math.min(window.devicePixelRatio || 1, 2)
          canvas.width = Math.floor(width * dpr)
          canvas.height = Math.floor(height * dpr)
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          particles = createParticles(capture.atmosphere, width, height)
        }

        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null
        observer?.observe(canvas)
        resize()

        if (!capture.active) {
          ctx.clearRect(0, 0, width, height)
          return () => {
            running = false
            observer?.disconnect()
          }
        }

        const windFactor = Math.max(0.4, Math.min(2.6, capture.windKmh / 14))

        const draw = () => {
          if (!running) return
          frame++
          ctx.clearRect(0, 0, width, height)

          const mode = capture.atmosphere

          if (mode === "clear-day") {
            // Subtle warm volumetric sun glow from top-right
            const grad = ctx.createRadialGradient(width * 0.85, height * 0.08, 10, width * 0.85, height * 0.08, width * 0.65)
            grad.addColorStop(0, "rgba(255, 232, 163, 0.22)")
            grad.addColorStop(0.45, "rgba(255, 210, 128, 0.06)")
            grad.addColorStop(1, "rgba(255, 210, 128, 0)")
            ctx.fillStyle = grad
            ctx.fillRect(0, 0, width, height)

            for (const p of particles) {
              p.x += p.vx * windFactor
              p.y += p.vy + Math.sin(frame * 0.012 + p.phase) * 0.14
              if (p.x > width + 20) p.x = -20
              if (p.y < -20) p.y = height + 20
              if (p.y > height + 20) p.y = -20
              const pulse = 0.65 + 0.35 * Math.sin(frame * 0.025 + p.phase)
              ctx.beginPath()
              ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
              ctx.fillStyle = `rgba(255, 244, 214, ${p.alpha * pulse})`
              ctx.fill()
            }
          } else if (mode === "clear-night") {
            for (const p of particles) {
              const twinkle = 0.45 + 0.55 * Math.sin(frame * (0.02 + p.z * 0.02) + p.phase)
              ctx.beginPath()
              ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
              ctx.fillStyle = p.phase > 4.5
                ? `rgba(253, 230, 178, ${p.alpha * twinkle})`
                : `rgba(226, 238, 255, ${p.alpha * twinkle})`
              ctx.fill()
            }
            if (!shootingStar && Math.random() < 0.008) {
              shootingStar = {
                x: rand(width * 0.25, width * 0.9),
                y: rand(height * 0.05, height * 0.35),
                vx: rand(-14, -9),
                vy: rand(4, 7),
                life: 0,
                maxLife: 28,
              }
            }
            if (shootingStar) {
              shootingStar.x += shootingStar.vx
              shootingStar.y += shootingStar.vy
              shootingStar.life++
              const t = 1 - shootingStar.life / shootingStar.maxLife
              const tailX = shootingStar.x - shootingStar.vx * 4.5
              const tailY = shootingStar.y - shootingStar.vy * 4.5
              const g = ctx.createLinearGradient(shootingStar.x, shootingStar.y, tailX, tailY)
              g.addColorStop(0, `rgba(255, 255, 255, ${0.9 * t})`)
              g.addColorStop(1, "rgba(255, 255, 255, 0)")
              ctx.strokeStyle = g
              ctx.lineWidth = 1.6
              ctx.beginPath()
              ctx.moveTo(shootingStar.x, shootingStar.y)
              ctx.lineTo(tailX, tailY)
              ctx.stroke()
              if (shootingStar.life >= shootingStar.maxLife) shootingStar = null
            }
          } else if (mode === "snow") {
            for (const p of particles) {
              p.x += (p.vx + Math.sin(frame * 0.016 * p.z + p.phase) * 0.7 + 0.45 * windFactor) * p.z
              p.y += p.vy
              if (p.y > height + 10) {
                p.y = -10
                p.x = rand(-40, width + 40)
              }
              if (p.x > width + 20) p.x = -20
              if (p.x < -20) p.x = width + 20

              const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 1.9)
              g.addColorStop(0, `rgba(255, 255, 255, ${p.alpha})`)
              g.addColorStop(0.55, `rgba(226, 241, 255, ${p.alpha * 0.48})`)
              g.addColorStop(1, "rgba(226, 241, 255, 0)")
              ctx.fillStyle = g
              ctx.beginPath()
              ctx.arc(p.x, p.y, p.size * 1.9, 0, Math.PI * 2)
              ctx.fill()
            }
          } else if (mode === "rain" || mode === "storm") {
            const windX = -1.6 * windFactor
            ctx.lineCap = "round"
            for (const p of particles) {
              p.x += (p.vx + windX) * p.z
              p.y += p.vy
              if (p.y > height + 20) {
                if (p.z > 0.65 && splashes.length < 28) {
                  splashes.push({
                    x: p.x,
                    y: height - rand(4, 24),
                    r: 1,
                    maxR: rand(8, 18) * p.z,
                    alpha: 0.42 * p.z,
                  })
                }
                p.y = rand(-80, -10)
                p.x = rand(-60, width + 120)
              }
              if (p.x < -80) p.x = width + 80
              ctx.strokeStyle = `rgba(196, 224, 255, ${p.alpha})`
              ctx.lineWidth = p.z * 1.3
              ctx.beginPath()
              ctx.moveTo(p.x, p.y)
              ctx.lineTo(p.x - (p.vx + windX) * 1.25, p.y - p.size)
              ctx.stroke()
            }

            // Rain splashes
            for (let i = splashes.length - 1; i >= 0; i--) {
              const s = splashes[i]
              s.r += 0.85
              s.alpha *= 0.9
              ctx.strokeStyle = `rgba(205, 232, 255, ${s.alpha})`
              ctx.lineWidth = 1
              ctx.beginPath()
              ctx.ellipse(s.x, s.y, s.r, s.r * 0.28, 0, 0, Math.PI * 2)
              ctx.stroke()
              if (s.r >= s.maxR || s.alpha < 0.02) splashes.splice(i, 1)
            }

            // Procedural lightning on storm
            if (mode === "storm") {
              if (!bolt && Math.random() < 0.0055) {
                bolt = makeLightningBolt(width, height)
                flashAlpha = 0.22
              }
              if (flashAlpha > 0.004) {
                ctx.fillStyle = `rgba(220, 230, 255, ${flashAlpha})`
                ctx.fillRect(0, 0, width, height)
                flashAlpha *= 0.84
              }
              if (bolt) {
                ctx.save()
                ctx.strokeStyle = `rgba(232, 240, 255, ${bolt.alpha})`
                ctx.shadowColor = "rgba(165, 195, 255, 0.95)"
                ctx.shadowBlur = 16
                ctx.lineWidth = 2
                ctx.beginPath()
                const [sx, sy] = bolt.points[0]
                ctx.moveTo(sx, sy)
                for (let i = 1; i < bolt.points.length; i++) {
                  ctx.lineTo(bolt.points[i][0], bolt.points[i][1])
                }
                ctx.stroke()
                ctx.restore()
                bolt.alpha *= 0.8
                if (bolt.alpha < 0.05) bolt = null
              }
            }
          } else {
            // cloudy / fog layered atmospheric mist
            for (const p of particles) {
              p.x += p.vx * windFactor
              p.y += Math.sin(frame * 0.008 + p.phase) * 0.08
              if (p.x - p.size > width + 80) p.x = -p.size - 40
              const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size)
              g.addColorStop(0, `rgba(218, 228, 240, ${p.alpha})`)
              g.addColorStop(0.6, `rgba(180, 198, 218, ${p.alpha * 0.4})`)
              g.addColorStop(1, "rgba(180, 198, 218, 0)")
              ctx.fillStyle = g
              ctx.beginPath()
              ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
              ctx.fill()
            }
          }

          rafId = requestAnimationFrame(draw)
        }

        rafId = requestAnimationFrame(draw)

        return () => {
          running = false
          cancelAnimationFrame(rafId)
          observer?.disconnect()
        }
      }),
      (stop) => Effect.sync(stop),
    ),
)
