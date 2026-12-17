import type { Article } from "./article-model"
import { articleHref } from "./paths"

export function markdown(article: Article, origin?: string) {
  const absoluteLinks = (text: string) =>
    origin ? text.replace(/\]\((\/[^)\s]+)\)/g, (_, path: string) => "](" + new URL(path, origin).href + ")") : text
  const path = articleHref(article.slug)
  const url = origin ? new URL(path, origin).href : path
  const blocks = ["# " + article.title, url, absoluteLinks(article.summary)]
  for (const section of article.sections) {
    blocks.push((section.subsection ? "### " : "## ") + section.title, absoluteLinks(section.body))
    if (section.list?.length) {
      blocks.push(section.list.map((item) => "- " + absoluteLinks(item)).join("\n"))
    }
    if (section.table) {
      const header = section.table.headers ?? ["Option", "Description"]
      const rows = section.table.rows.map(([a, b]) => `| ${absoluteLinks(a)} | ${absoluteLinks(b)} |`)
      blocks.push([`| ${header[0]} | ${header[1]} |`, "| --- | --- |", ...rows].join("\n"))
    }
    if (section.code) {
      if (section.file) blocks.push("**" + section.file + "**")
      blocks.push("```\n" + section.code + "\n```")
    }
    if (section.demo === "history") blocks.push("[Try the navigation demo](" + url + "#" + section.id + ")")
    if (section.demo === "route") blocks.push("[Try the route](" + url + "#" + section.id + ")")
    if (section.callout)
      blocks.push(`> **${section.callout.kind.toUpperCase()}**: ${absoluteLinks(section.callout.body)}`)
    if (section.note) blocks.push("> " + absoluteLinks(section.note))
  }
  return blocks.join("\n\n")
}
