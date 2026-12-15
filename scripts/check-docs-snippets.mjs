// Compile the TypeScript on the documentation site. Each article's whole files
// (`file: "src/app.ts"`) are written in reading order on top of the files of the
// earlier articles of its project, and every state an article leaves is compiled
// against the installed packages. An excerpt labelled `src/x.ts · append`,
// `· replace <name>` or `· before <name>` edits that file of the project as the guide
// asks. Other excerpts compile only when marked `check: "compile"`; a snippet opts out
// with `check: "skip"`.
import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { runnerImport } from "vite-plus"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const docs = join(root, "examples/docs")
const { module } = await runnerImport(join(docs, "src/articles.ts"), {
  configFile: false,
  root: docs,
  logLevel: "error",
})

/** A path of the reader's project, written as the snippet's file name. */
const wholeFile = /^(?:src|test)\/[\w./-]+\.ts$|^vite\.config\.ts$/
/** An edit of such a file: `src/queries.ts · append`, `src/views.ts · replace detail`. */
const fileEdit = /^((?:src|test)\/[\w./-]+\.ts) · (append|replace|before) ?([\w$]*)$/

/** Where a top-level declaration of `name` starts and ends in a module's text. */
function declarationSpan(text, name) {
  const lines = text.split("\n")
  const start = lines.findIndex((line) => new RegExp(`^(?:export )?(?:const|class|function) ${name}\\b`).test(line))
  if (start < 0) return undefined
  let end = start + 1
  while (end < lines.length && !/^(?:export |const |class |function |import |\/\/)/.test(lines[end])) end++
  while (end > start + 1 && lines[end - 1].trim() === "") end--
  return { lines, start, end }
}

/** The file after the edit an excerpt describes, or nothing when it cannot apply. */
function edited(current, how, name, code) {
  if (current === undefined) return undefined
  if (how === "append") return current + "\n\n" + code
  const span = declarationSpan(current, name)
  if (!span) return undefined
  const { lines, start, end } = span
  const replaced = how === "replace" ? [code] : [code, "", ...lines.slice(start, end)]
  return [...lines.slice(0, start), ...replaced, ...lines.slice(end)].join("\n")
}

const states = []
const projects = new Map()
/** The files each article leaves, for an article that starts from it. */
const after = new Map()
let excerpts = 0
for (const article of module.articles) {
  const project = article.project ?? article.slug
  const files = new Map((article.startsFrom ? after.get(article.startsFrom) : projects.get(project)) ?? [])
  for (const { file, code } of article.prelude ?? []) files.set(file, code)
  let changed = false
  for (const section of article.sections) {
    if (!section.code || section.check === "skip") continue
    const edit = section.file ? fileEdit.exec(section.file) : null
    if (section.file && wholeFile.test(section.file)) {
      files.set(section.file, section.code)
      changed = true
    } else if (edit) {
      const [, file, how, name] = edit
      const next = edited(files.get(file), how, name, section.code)
      if (next === undefined) throw new Error(`${article.slug}#${section.id}: cannot ${how} ${name} in ${file}`)
      files.set(file, next)
      changed = true
    } else if (section.check === "compile") {
      files.set(`src/${article.slug}-${section.id}.ts`, section.code)
      excerpts++
      changed = true
    }
  }
  projects.set(project, files)
  after.set(article.slug, files)
  if (changed) states.push({ name: `${project}/${article.slug}`, files })
}

const dir = await mkdtemp(join(root, "docs-snippets-"))
try {
  const modules = []
  for (const { name, files } of states) {
    for (const [file, code] of files) {
      const path = join(dir, name, file)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, code + "\n")
      modules.push(path)
    }
  }
  const compile = spawnSync(
    process.execPath,
    [
      join(root, "node_modules/typescript/bin/tsc"),
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--module",
      "preserve",
      "--target",
      "esnext",
      "--lib",
      "esnext,dom,dom.iterable",
      "--types",
      "node,vite/client",
      ...modules,
    ],
    { stdio: "inherit", cwd: root },
  )
  if (compile.status !== 0) {
    process.exitCode = 1
    console.error(
      "Fix the snippets above. Each folder is named <project>/<article>, after the state an article leaves.",
    )
  } else {
    console.log(`Compiled ${modules.length} files in ${states.length} article states, ${excerpts} of them excerpts`)
  }
} finally {
  await rm(dir, { recursive: true, force: true })
}
