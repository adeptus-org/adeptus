import { earth, space } from "./earth"
import { drawMarkers, positions, track, type Satellite, type Vehicles } from "./orbits"

export type { Satellite }

export interface Globe {
  readonly select: (id: Satellite) => void
  readonly pause: (paused: boolean) => void
  readonly paths: (visible: boolean) => void
  readonly zoom: (factor: number) => void
  readonly reset: () => void
  readonly destroy: () => void
}

interface Options {
  readonly vehicles: Vehicles
  readonly selected: Satellite
  readonly onSelect: (id: Satellite) => void
  readonly paused?: boolean
  readonly paths?: boolean
}

const start = { yaw: 0.12, pitch: 0.36, scale: 1 }
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))

/** The static globe, stars and tracks are reprojected only on interaction.
 * A single compositing pass animates the satellites while visible. */
export const mountGlobe = (canvas: HTMLCanvasElement, options: Options): Globe => {
  const surface = canvas.ownerDocument.createElement("canvas")
  const map = surface.getContext("2d", { alpha: false })
  const pen = canvas.getContext("2d", { alpha: false })
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
  const controls = new AbortController()
  const { signal } = controls
  let view = { ...start }
  let selected = options.selected
  let paused = options.paused ?? false
  let paths = options.paths ?? true
  let width = 0
  let height = 0
  let ratio = 1
  let radius = 0
  let elapsed = 0
  let stamp = performance.now()
  let dirty = true
  let visible = true
  let frame = 0
  let timer = 0
  let hovered: Satellite | undefined
  let drag: { id: number; x: number; y: number; moved: boolean } | undefined

  const animate = () => !paused && !motion.matches && !drag
  const request = () => {
    if (signal.aborted || document.hidden || !visible || frame) return
    window.clearTimeout(timer)
    frame = window.requestAnimationFrame(draw)
  }
  const refresh = () => {
    dirty = true
    request()
  }

  function draw(time: number) {
    frame = 0
    if (!pen || !map || !width || !height || !visible || document.hidden) return
    if (animate()) elapsed += clamp(time - stamp, 0, 125) / 1000
    stamp = time
    if (dirty) {
      radius = Math.min(width * 0.3, height * 0.39) * view.scale
      map.setTransform(ratio, 0, 0, ratio, 0, 0)
      space(map, width, height)
      map.translate(width / 2, height / 2)
      earth(map, radius, view.yaw, view.pitch)
      if (paths) track(map, radius, selected, options.vehicles[selected].color)
      dirty = false
    }
    pen.resetTransform()
    pen.drawImage(surface, 0, 0)
    pen.setTransform(ratio, 0, 0, ratio, (width * ratio) / 2, (height * ratio) / 2)
    drawMarkers(pen, positions(radius, elapsed), options.vehicles, width, height, selected, hovered, elapsed)
    if (animate()) timer = window.setTimeout(request, 66)
  }

  const resize = () => {
    width = canvas.clientWidth
    height = canvas.clientHeight
    ratio = Math.min(window.devicePixelRatio, 2, 2300 / Math.max(width, height))
    canvas.width = surface.width = Math.round(width * ratio)
    canvas.height = surface.height = Math.round(height * ratio)
    refresh()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  const viewport = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    request()
  })
  viewport.observe(canvas)
  document.addEventListener("visibilitychange", request, { signal })
  motion.addEventListener("change", request, { signal })
  resize()

  const rotate = (dx: number, dy: number) => {
    view.yaw -= dx
    view.pitch = clamp(view.pitch + dy, -1.45, 1.45)
    refresh()
  }
  const zoom = (factor: number) => {
    view.scale = clamp(view.scale * factor, 0.66, 1.75)
    refresh()
  }
  const reset = () => {
    view = { ...start }
    refresh()
  }
  const hit = (event: PointerEvent) => {
    const x = event.offsetX - width / 2
    const y = event.offsetY - height / 2
    return positions(radius, elapsed).find(
      (mark) => Math.hypot(mark.x - x, mark.y - y) < (event.pointerType === "touch" ? 23 : 15),
    )?.orbit.id
  }
  const hover = (id?: Satellite) => {
    const cursor = drag ? "grabbing" : id ? "pointer" : "grab"
    if (hovered === id && canvas.style.cursor === cursor) return
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor
    hovered = id
    request()
  }
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || drag) return
      canvas.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
      hover()
    },
    { signal },
  )
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (!drag) return hover(hit(event))
      if (!radius || drag.id !== event.pointerId) return
      const dx = event.clientX - drag.x
      const dy = event.clientY - drag.y
      if (!drag.moved && Math.hypot(dx, dy) < 3) return
      drag = { id: drag.id, x: event.clientX, y: event.clientY, moved: true }
      rotate(dx / radius, dy / radius)
    },
    { signal },
  )
  canvas.addEventListener(
    "pointerup",
    (event) => {
      if (drag?.id !== event.pointerId) return
      const marker = hit(event)
      if (marker && !drag.moved) options.onSelect(marker)
      drag = undefined
      hover(marker)
    },
    { signal },
  )
  canvas.addEventListener(
    "lostpointercapture",
    (event) => {
      if (drag?.id !== event.pointerId) return
      drag = undefined
      hover()
    },
    { signal },
  )
  canvas.addEventListener("pointerleave", () => hover(), { signal })

  return {
    select: (id) => {
      if (selected === id) return
      selected = id
      refresh()
    },
    pause: (value) => {
      if (paused === value) return
      paused = value
      request()
    },
    paths: (value) => {
      if (paths === value) return
      paths = value
      refresh()
    },
    zoom,
    reset,
    destroy: () => {
      controls.abort()
      observer.disconnect()
      viewport.disconnect()
      window.clearTimeout(timer)
      window.cancelAnimationFrame(frame)
      surface.width = surface.height = 0
      canvas.style.removeProperty("cursor")
    },
  }
}
