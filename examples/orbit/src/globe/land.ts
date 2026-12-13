import { feature } from "topojson-client"
import atlas from "world-atlas/land-110m.json"

/**
 * Natural Earth land 1:110m via world-atlas. Rasterize the coastline once, then
 * sample equal-area latitude rows to keep the density even at the poles.
 */
const landPoints = (document: Document) => {
  const map = document.createElement("canvas")
  map.width = 1080
  map.height = 540
  const pen = map.getContext("2d", { willReadFrequently: true })
  const points: number[] = []
  if (!pen) return points

  const { geometry } = feature(atlas, atlas.objects.land.geometries[0])
  pen.setTransform(3, 0, 0, -3, 540, 270)
  for (const polygon of geometry.coordinates) {
    pen.beginPath()
    for (const ring of polygon) {
      pen.moveTo(ring[0][0], ring[0][1])
      for (const [lon, lat] of ring) pen.lineTo(lon, lat)
      pen.closePath()
    }
    pen.fill("evenodd")
  }
  const mask = pen.getImageData(0, 0, map.width, map.height).data
  for (let row = 0; row < 180; row++) {
    const lat = ((89.5 - row) * Math.PI) / 180
    const width = Math.cos(lat)
    const cells = Math.round(width * 360)
    for (let col = 0; col < cells; col++) {
      const x = (col + 0.5) / cells
      const offset = (row * 3 + 1) * map.width + Math.floor(x * map.width)
      if (mask[offset * 4 + 3] > 100) {
        const lon = (2 * x - 1) * Math.PI
        points.push(Math.sin(lon) * width, Math.sin(lat), Math.cos(lon) * width)
      }
    }
  }
  return points
}

let samples: number[] | undefined

/** Unit vectors, packed as triples. The atlas is shared by every mounted viewport. */
export const land = (document: Document) => (samples ??= landPoints(document))
