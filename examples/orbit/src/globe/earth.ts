import { land } from "./land"

export const tau = Math.PI * 2

const circle = (pen: CanvasRenderingContext2D, radius: number, fill: string | CanvasGradient) => {
  pen.beginPath()
  pen.arc(0, 0, radius, 0, tau)
  pen.fillStyle = fill
  pen.fill()
}

export const space = (pen: CanvasRenderingContext2D, width: number, height: number) => {
  const nebula = pen.createRadialGradient(width * 0.53, height * 0.29, 0, width * 0.5, height * 0.43, width * 0.69)
  nebula.addColorStop(0, "#2e2755")
  nebula.addColorStop(0.53, "#121325")
  nebula.addColorStop(1, "#090b12")
  pen.fillStyle = nebula
  pen.fillRect(0, 0, width, height)
  // Seeded so pointer and resize events never make stars flicker.
  let seed = 9001
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296
  }
  pen.fillStyle = "#d7deff"
  for (let i = 0; i < (width * height) / 450; i++) {
    const x = random() * width
    const y = random() * height
    const size = 0.45 + random() ** 4 * 1.15
    pen.globalAlpha = 0.12 + random() ** 2 * 0.72
    pen.fillRect(x, y, size, size)
    if (i % 71 === 0) {
      pen.fillRect(x - 2, y, 5, 0.6)
      pen.fillRect(x, y - 2, 0.6, 5)
    }
  }
  pen.globalAlpha = 1
}

export const earth = (pen: CanvasRenderingContext2D, r: number, yaw: number, pitch: number) => {
  const sin = Math.sin(pitch)
  const cos = Math.cos(pitch)
  const east = Math.sin(yaw)
  const north = Math.cos(yaw)
  pen.save()
  pen.rotate(-0.14)

  const glow = pen.createRadialGradient(0, 0, r * 0.98, 0, 0, r * 1.42)
  glow.addColorStop(0, "#a592ff88")
  glow.addColorStop(0.1, "#8161ff44")
  glow.addColorStop(0.38, "#784cea1c")
  glow.addColorStop(1, "#6048e000")
  circle(pen, r * 1.42, glow)

  const ocean = pen.createRadialGradient(-r * 0.37, -r * 0.71, 0, 0, 0, r * 1.22)
  ocean.addColorStop(0, "#453591")
  ocean.addColorStop(0.46, "#241d54")
  ocean.addColorStop(0.8, "#0c0d21")
  ocean.addColorStop(1, "#070812")
  circle(pen, r, ocean)
  pen.clip()

  // Orthographic projection of latitude and longitude lines.
  const gridPoint = (lat: number, lon: number, start: boolean) => {
    const depth = Math.cos(lat) * Math.cos(lon)
    const height = Math.sin(lat)
    const x = Math.cos(lat) * Math.sin(lon) * r
    const y = (depth * sin - height * cos) * r
    if (!start && depth * cos + height * sin > 0) pen.lineTo(x, y)
    else pen.moveTo(x, y)
  }
  pen.beginPath()
  const degree = Math.PI / 180
  for (let parallel = -75; parallel <= 75; parallel += 15) {
    for (let lon = -180; lon <= 180; lon += 2) gridPoint(parallel * degree, lon * degree, lon === -180)
  }
  for (let meridian = -180; meridian < 180; meridian += 15) {
    for (let lat = -90; lat <= 90; lat += 2) gridPoint(lat * degree, meridian * degree - yaw, lat === -90)
  }
  pen.lineWidth = 0.6
  pen.strokeStyle = "#b5b0fd49"
  pen.stroke()

  const dots = land(pen.canvas.ownerDocument)
  const light = pen.createRadialGradient(-r * 0.4, -r * 0.52, r * 0.1, 0, 0, r * 1.42)
  light.addColorStop(0, "#e2ddff")
  light.addColorStop(0.38, "#b598ff")
  light.addColorStop(0.73, "#6048c1")
  light.addColorStop(1, "#2c285f")
  pen.fillStyle = light
  pen.beginPath()
  for (let i = 0; i < dots.length; i += 3) {
    const z = dots[i + 2] * north + dots[i] * east
    const depth = z * cos + dots[i + 1] * sin
    if (depth < 0) continue
    const x = (dots[i] * north - dots[i + 2] * east) * r
    const y = (z * sin - dots[i + 1] * cos) * r
    const size = r * (0.0025 + depth * 0.0031)
    pen.moveTo(x + size, y)
    pen.arc(x, y, size, 0, tau)
  }
  pen.fill()

  const rim = pen.createRadialGradient(0, 0, r * 0.83, 0, 0, r)
  rim.addColorStop(0, "#9f8dff00")
  rim.addColorStop(0.82, "#806df926")
  rim.addColorStop(1, "#b6a8ffc0")
  circle(pen, r, rim)
  pen.strokeStyle = "#eae3ffb3"
  pen.lineWidth = 2
  pen.stroke()
  pen.restore()
}
