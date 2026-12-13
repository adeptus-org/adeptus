// The land layer of World Atlas v2 is one MultiPolygon in a GeometryCollection.
declare module "world-atlas/land-110m.json" {
  import type { GeometryCollection, MultiPolygon, Topology } from "topojson-specification"
  const atlas: Topology<{ land: GeometryCollection & { geometries: [MultiPolygon] } }>
  export default atlas
}
