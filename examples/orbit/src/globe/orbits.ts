import type { SatelliteId } from "../live/protocol"
import { tau } from "./earth"

interface Orbit {
  readonly id: SatelliteId
  readonly radius: number
  readonly height: number
  readonly tilt: number
  readonly phase: number
}

export type Satellite = SatelliteId
export type Vehicles = Readonly<Record<Satellite, { readonly name: string; readonly color: string }>>

// Artists' projection of simulated orbits, in units of the visible Earth radius.
// Nearby passes are solid. The part behind Earth has a dotted ground trace.
const paths: readonly Orbit[] = [
  { id: "aura", radius: 1.79, height: 0.52, tilt: -0.4, phase: -0.96 },
  { id: "terra", radius: 1.57, height: 0.7, tilt: 0.5, phase: 2.88 },
  { id: "noaa", radius: 1.19, height: 0.33, tilt: -1.08, phase: 2.81 },
  { id: "sentinel", radius: 1.23, height: 0.44, tilt: 1.1, phase: 3.78 },
  { id: "landsat", radius: 1.66, height: 0.69, tilt: -0.11, phase: 0.69 },
  { id: "suomi", radius: 1.47, height: 0.53, tilt: 0.22, phase: 2.02 },
]

interface Mark {
  readonly x: number
  readonly y: number
  readonly orbit: Orbit
}

export const positions = (r: number, elapsed: number): Mark[] =>
  paths.map((orbit) => {
    const theta = orbit.phase + (elapsed * 0.014) / orbit.radius ** 1.5
    const a = Math.cos(theta) * orbit.radius * r
    const b = Math.sin(theta) * orbit.height * r
    return {
      orbit,
      x: a * Math.cos(orbit.tilt) - b * Math.sin(orbit.tilt),
      y: b * Math.cos(orbit.tilt) + a * Math.sin(orbit.tilt),
    }
  })

export const track = (pen: CanvasRenderingContext2D, r: number, selected: Satellite, color: string) => {
  pen.save()
  for (const orbit of paths) {
    const bright = orbit.id === selected
    const a = orbit.radius * r
    const b = orbit.height * r
    const edge = Math.acos(Math.sqrt((r * r - b * b) / (a * a - b * b)))
    const far = Math.PI + edge
    const near = tau - edge
    pen.beginPath()
    pen.ellipse(0, 0, a, b, orbit.tilt, near, far + tau)
    pen.lineWidth = bright ? 1.7 : 0.9
    pen.strokeStyle = bright ? color : "#b4b5f063"
    pen.shadowColor = color
    pen.shadowBlur = bright ? 8 : 0
    pen.stroke()
    pen.beginPath()
    pen.ellipse(0, 0, a, b, orbit.tilt, far, near)
    pen.setLineDash([2, 4])
    pen.strokeStyle = bright ? color + "b5" : "#b0b3df4a"
    pen.stroke()
    pen.setLineDash([])
  }
  pen.restore()
}

const label = (pen: CanvasRenderingContext2D, mark: Mark, width: number, height: number, name: string) => {
  pen.font = '600 12px "Inter Variable", system-ui, sans-serif'
  const box = pen.measureText(name).width + 22
  const x = mark.x + 25 + box > width * 0.5 - 8 ? -23 - box : 23
  const y = Math.min(height * 0.5 - 20 - mark.y, Math.max(-height * 0.5 + 20 - mark.y, 0))
  pen.beginPath()
  pen.roundRect(x, y - 13, box, 26, 7)
  pen.fillStyle = "#16152bf2"
  pen.fill()
  pen.strokeStyle = "#cabaFF8a"
  pen.lineWidth = 1
  pen.stroke()
  pen.fillStyle = "#f9f8ff"
  pen.textBaseline = "middle"
  pen.fillText(name, x + 11, y + 0.5)
}

const glyph = (pen: CanvasRenderingContext2D) => {
  pen.rotate(-0.52)
  pen.fillStyle = "#110e26"
  pen.fillRect(-6, -0.8, 12, 1.6)
  pen.fillRect(-2.5, -4, 5, 8)
  pen.fillRect(-8, -3, 4, 6)
  pen.fillRect(4, -3, 4, 6)
  pen.strokeStyle = "#110e26"
  pen.lineWidth = 1.1
  pen.beginPath()
  pen.arc(0, 3, 3.8, 0.2, Math.PI - 0.2)
  pen.moveTo(0, 6)
  pen.lineTo(0, 9)
  pen.stroke()
}

/** At high zoom the tracked satellite can leave the viewport. Point at its
 * position from the edge rather than losing the active satellite's name. */
const direction = (pen: CanvasRenderingContext2D, angle: number) => {
  pen.rotate(angle)
  pen.fillStyle = "#110e26"
  pen.beginPath()
  pen.moveTo(-6, -6)
  pen.lineTo(8, 0)
  pen.lineTo(-6, 6)
  pen.lineTo(-3, 0)
  pen.closePath()
  pen.fill()
}

const point = (pen: CanvasRenderingContext2D, radius: number, fill: string) => {
  pen.beginPath()
  pen.arc(0, 0, radius, 0, tau)
  pen.fillStyle = fill
  pen.fill()
  pen.stroke()
}

export const drawMarkers = (
  pen: CanvasRenderingContext2D,
  markers: readonly Mark[],
  vehicles: Vehicles,
  width: number,
  height: number,
  selected: Satellite,
  hovered: Satellite | undefined,
  elapsed: number,
) => {
  const pulse = (elapsed * 0.42) % 1
  const active = markers.find((m) => m.orbit.id === selected)
  for (const mark of markers) {
    if (mark === active) continue
    pen.save()
    pen.translate(mark.x, mark.y)
    const { name, color } = vehicles[mark.orbit.id]
    const hover = mark.orbit.id === hovered
    pen.strokeStyle = color + "98"
    pen.lineWidth = 1
    point(pen, hover ? 10 : 7, color + "33")
    pen.shadowBlur = 9
    pen.shadowColor = color
    pen.strokeStyle = color
    point(pen, hover ? 4.5 : 3.5, "#f5f5ff")
    pen.shadowBlur = 0
    if (hover) label(pen, mark, width, height, name)
    pen.restore()
  }
  if (!active) return
  const { name, color } = vehicles[selected]
  const scale = Math.min(
    1,
    (width / 2 - 21) / Math.max(1, Math.abs(active.x)),
    (height / 2 - 21) / Math.max(1, Math.abs(active.y)),
  )
  const place = { ...active, x: scale * active.x, y: scale * active.y }
  pen.save()
  pen.translate(place.x, place.y)
  pen.lineWidth = 1
  pen.globalAlpha = 1 - pulse
  pen.strokeStyle = color
  point(pen, 16 + 12 * pulse, color + "44")
  pen.globalAlpha = 1
  pen.strokeStyle = "#ffffffde"
  pen.shadowBlur = 16
  pen.shadowColor = color
  point(pen, 13, color)
  pen.shadowBlur = 0
  if (!hovered || hovered === selected) label(pen, place, width, height, name)
  if (scale < 1) direction(pen, Math.atan2(active.y, active.x))
  else glyph(pen)
  pen.restore()
}
