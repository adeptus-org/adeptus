import { mkdir, writeFile } from "node:fs/promises"
import { articles, markdown } from "./.vp/adeptus-ssr/entry.server.js"

const index = ["# Adeptus", "> Full-stack TypeScript with Effect.", "## Guides"]
const guides = []
await mkdir("dist/docs", { recursive: true })
for (const article of articles) {
  const path = `/docs/${article.slug}.md`
  const guide = markdown(article)
  index.push(`- [${article.title}](${path}): ${article.summary.replace(/\s+/g, " ")}`)
  guides.push(guide)
  await writeFile("dist" + path, guide + "\n")
}
await writeFile("dist/llms.txt", index.join("\n") + "\n")
await writeFile("dist/llms-full.txt", guides.join("\n\n---\n\n") + "\n")
