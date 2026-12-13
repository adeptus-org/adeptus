/** A mount owns the prefix itself and its descendants. A trailing slash is optional. */
export const matchesPrefix = (pathname: string, prefix: string): boolean => {
  const base = prefix.replace(/\/$/, "")
  return prefix.startsWith("/") && (pathname === base || pathname.startsWith(base + "/"))
}
