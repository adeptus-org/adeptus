// The guides as JSON, so the site's main bundle carries only what every page needs:
// an index of the guides (slug, title, summary, group) for the menu, page titles and
// the pager; one module per guide, loaded when its page is opened; and the text that
// search reads, loaded when the reader opens search. Written from `src/articles.ts`
// whenever Vite starts, and again in development when a guide's module changes.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { Schema } from "effect"
import { runnerImport, type Plugin } from "vite-plus"
import { Article, type ArticleSummary, type SearchIndex, type SearchSection } from "./src/article-model"

const decodeArticles = Schema.decodeUnknownSync(Schema.Array(Article))

const searchSection = (section: Article["sections"][number]): SearchSection => ({
  id: section.id,
  title: section.title,
  prose: [
    section.body,
    section.callout?.body,
    section.note,
    section.list?.join(" "),
    section.table?.rows.map(([a, b]) => `${a} ${b}`).join(" "),
  ]
    .filter(Boolean)
    .join(" "),
  code: [section.file, section.code].filter(Boolean).join(" "),
})

/** Write `text` unless the file already holds it, so an unchanged guide does not reload. */
async function writeChanged(file: string, text: string) {
  const current = await readFile(file, "utf8").catch(() => undefined)
  if (current !== text) await writeFile(file, text)
}

/** Write the guides' JSON under `src/generated/guides/`, and name the modules read. */
export async function writeGuides(root: string) {
  const output = join(root, "src/generated/guides")
  const pages = join(output, "page")
  const { module, dependencies } = await runnerImport<{ articles: unknown }>(join(root, "src/articles.ts"), {
    configFile: false,
    root,
    logLevel: "error",
  })
  const articles = decodeArticles(module.articles)
  await mkdir(pages, { recursive: true })
  const index: ReadonlyArray<ArticleSummary> = articles.map(({ slug, title, summary, group }) => ({
    slug,
    title,
    summary,
    group,
  }))
  const search: SearchIndex = articles.map(({ slug, sections }) => ({ slug, sections: sections.map(searchSection) }))
  await writeChanged(join(output, "index.json"), JSON.stringify(index) + "\n")
  await writeChanged(join(output, "search.json"), JSON.stringify(search) + "\n")
  const files = new Set(articles.map(({ slug }) => slug + ".json"))
  for (const article of articles)
    await writeChanged(join(pages, article.slug + ".json"), JSON.stringify(article) + "\n")
  for (const file of await readdir(pages)) if (!files.has(file)) await rm(join(pages, file))
  return new Set(dependencies.map((file) => resolve(root, file)))
}

export function guideData(): Plugin {
  let root = process.cwd()
  let sources = new Set<string>()
  return {
    name: "docs:guide-data",
    async configResolved(config) {
      root = config.root
      sources = await writeGuides(root)
    },
    configureServer(server) {
      server.watcher.on("change", (file) => {
        if (!sources.has(resolve(file))) return
        void writeGuides(root).then(
          (read) => {
            sources = read
          },
          (error: unknown) => server.config.logger.error(`Could not write the guides: ${String(error)}`),
        )
      })
    },
  }
}
