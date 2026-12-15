/** If-None-Match on GET compares opaque tags weakly, including tags weakened by a CDN. */
export function matchesEtag(header: string | null, etag: string): boolean {
  return (
    header?.trim() === "*" || header?.split(",").some((value) => value.trim().replace(/^W\//, "") === etag) === true
  )
}
