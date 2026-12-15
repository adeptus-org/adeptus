import { escapeText } from "../renderer/Html"

/** The public origin a static site is served from, for the absolute URLs a sitemap needs. */
export interface SitemapOptions {
  readonly origin: string
}

/** The site's public origin, checked once: an `https:` or `http:` origin, nothing after it. */
export const siteOrigin = (options: SitemapOptions): string => {
  const url = URL.parse(options.origin)
  if (
    url === null ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error("sitemap.origin must be the site's public origin, such as https://example.com: " + options.origin)
  }
  return url.origin
}

/** The sitemap of the pages a static build wrote, in the order they were listed. */
export const sitemapOf = (origin: string, paths: ReadonlyArray<string>): string =>
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  paths.map((path) => "  <url><loc>" + escapeText(new URL(path, origin).href) + "</loc></url>\n").join("") +
  "</urlset>\n"

/** A robots.txt that lets every crawler in and points it to the sitemap. */
export const robotsOf = (origin: string): string =>
  "User-agent: *\nAllow: /\n\nSitemap: " + new URL("/sitemap.xml", origin).href + "\n"
