#!/usr/bin/env node
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { stdin, stdout } from "node:process"
import { createInterface } from "node:readline/promises"
import { parseArgs } from "node:util"

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"))

// The Node versions every dependency of a project supports: Vite+ and Vitest
// for all templates, plus the Cloudflare CLI for the Worker.
const engines = {
  node: "^22.18.0 || ^24.11.0 || >=26.15.1",
  cloudflare: "^22.23.0 || ^24.22.0 || ^26.15.1",
}
const nodeRange = (template) => (template === "cloudflare" ? engines.cloudflare : engines.node)

const usage = `npm create adeptus@latest <folder> -- --template <name>
npx create-adeptus@latest <folder> --template <name>

Choose a new or empty directory. Omit the template to choose interactively.

  app         Server rendering on Node.js with browser navigation (default)
  static      Pre-rendered HTML pages that work without JavaScript
  spa         Browser-only app with an index.html fallback
  cloudflare  Server rendering on Cloudflare Workers with static assets

Requires Node.js ${engines.node} (${engines.cloudflare} for cloudflare).
Then run cd <folder>, npm install and npm run dev.`

const nextSteps = {
  app: "Run `npm start` after building to serve the app on Node.js. Add server services in `src/app.server.ts` (`appLayer` once per server entry, `services` for each request) and form handlers in `src/**/*.actions.server.ts`. The type check runs `adeptus sync` to verify those handlers.",
  static:
    "Edit `trails` in `src/app.ts` to change the exported `pagePaths`. The build writes an HTML file per URL and a `404.html` page. Publish `dist/` on a static host with directory indexes.",
  spa: "Serve `dist/` on a static host. Configure the host to serve `index.html` for navigation requests so a direct visit to `/trails/Calima` opens the right page.",
  cloudflare:
    "Edit `src/app.server.ts`: `appLayer` for services the Worker keeps, `services` for each request. Check the Worker name in `cloudflare.config.ts` and the account selected in the Cloudflare CLI before running `npm run deploy`.",
}

// Templates whose dev server runs on Node.js get the DevTools panel and its MCP
// endpoint. The Vite bridge cannot load inside the Worker runtime of the
// Cloudflare plugin, and the static template runs no JavaScript.
const inspected = (template) => template === "app" || template === "spa" || template === "cloudflare"
const serverCode = (template) => template === "app" || template === "cloudflare"

function readme(name, template) {
  return `# ${name}

This project uses the Adeptus \`${template}\` template. Use Node.js ${nodeRange(template)} and npm.

\`\`\`sh
npm install
npm run dev
\`\`\`

Open the local URL printed by Vite, then follow the Calima link. Edit the pages in
\`src/app.ts\` and styles in \`src/style.css\`.

## Verify a production build

\`\`\`sh
npm run typecheck
npm run lint
npm test
npm run build
npm run preview
\`\`\`

${nextSteps[template]}

The guide for your installed version is \`node_modules/@adeptus/core/README.md\`. Coding agents start from \`AGENTS.md\`.
`
}

function agentGuide(template) {
  const commands = [
    ["npm run dev", "Start the Vite dev server"],
    [
      "npm run typecheck",
      serverCode(template)
        ? "Generate the server imports with `adeptus sync`, then run `tsc --noEmit`"
        : "Run `tsc --noEmit`",
    ],
    [
      "npm run lint",
      "Lint `src/` for the framework's practices. Each message names what to use instead" +
        (inspected(template) ? ", such as the `@adeptus/ui` control for a raw one" : ""),
    ],
    ["npm test", "Run the Vitest tests in `src/**/*.test.ts`"],
    ["npm run build", "Build for production"],
    ["npm run preview", "Serve the production build"],
    ...(template === "app" ? [["npm start", "Run the built Node.js server"]] : []),
    ...(template === "cloudflare"
      ? [["npm run deploy", "Build and deploy the Worker with the Cloudflare CLI. Ask before running it"]]
      : []),
  ]
  const files = [
    "- `src/app.ts`: the pages. `App.define` and `Page.define` from `@adeptus/core/web` declare URLs, data and views.",
    "- `src/style.css`: global styles, included automatically. If you replace it, keep the `data-navigation`, `.progress` and `.failure` rules: they show that a tap worked while a page loads, and that a page did not open.",
    "- `src/app.test.ts`: a navigation test with `Testing.router` from `@adeptus/core/testing`. Add tests next to it.",
    ...(template === "spa"
      ? []
      : ["- `src/server.test.ts`: the document the server answers, in process, with `Testing.server`."]),
    ...(serverCode(template)
      ? [
          "- `src/app.server.ts`: server-only `appLayer`, built once per server entry, and `services`, a Layer or a function from `Request` to a Layer built for each request.",
          "- `src/**/*.actions.server.ts`: form action handlers, discovered by the Vite plugin.",
        ]
      : []),
    ...(template === "static" ? ["- `pagePaths` in `src/app.ts`: every URL written at build time."] : []),
    ...(template === "cloudflare"
      ? ["- `cloudflare.config.ts` and `worker.ts`: the Worker. Use the `cf` CLI, not Wrangler."]
      : []),
  ]
  const devtools = inspected(template)
    ? `
## Inspect the running app

\`npm run dev\` serves the DevTools MCP endpoint at \`http://localhost:5173/__adeptus/mcp\`, registered as \`adeptus\` in \`.mcp.json\`. Update the port there if Vite prints another one. Open the app in a browser tab, call \`list_tabs\`, then \`get_snapshot\`, \`navigate\` and \`get_trace\`. Follow \`node_modules/@adeptus/core/skills/adeptus-verify/references/mcp.md\`.
`
    : ""
  return `# Agent guide

This is an Adeptus \`${template}\` project: a full-stack TypeScript framework on Effect and Vite. Do not translate React or Next.js patterns.

Resolve each package path below from the app directory. If dependencies are hoisted, use the nearest ancestor node_modules containing that package. For example, run \`node -p "require.resolve('@adeptus/core/package.json')"\` to find the core package root.

Before writing code, read \`node_modules/@adeptus/core/AGENTS.md\`. It matches the installed version.${inspected(template) ? " `node_modules/@adeptus/ui/AGENTS.md` and `node_modules/@adeptus/devtools/AGENTS.md` cover the UI controls and DevTools." : ""} For Effect itself, read \`node_modules/effect/AGENTS.md\`.

## Skills

For a website brief, begin with the core skill. For UI state, read section 4 of the core skill before the focused skills. Use the project’s existing setup and branding.

- \`node_modules/@adeptus/core/skills/adeptus-core/SKILL.md\`: pages, routes, links, data loading, navigation policy and components.
- For focused tasks, use \`adeptus-routing\`, \`adeptus-data\` or \`adeptus-interactions\` under \`node_modules/@adeptus/core/skills/\`.
- \`node_modules/@adeptus/core/skills/adeptus-fullstack/SKILL.md\`: server rendering, server services, form actions, queries and live events (EventSource).
- \`node_modules/@adeptus/core/skills/adeptus-verify/SKILL.md\`: tests and the DevTools MCP.
${inspected(template) ? "- `node_modules/@adeptus/ui/skills/adeptus-ui/SKILL.md`: use `@adeptus/ui` for every control it covers, including buttons and inputs. Use `ui.el` for structure, links and forms.\n" : ""}
The project prepare script links the installed skills into \`.agents/skills/\` and \`.claude/skills/\`. If install scripts were disabled, run \`npx adeptus init\` from the project root.

## Commands

| Command | What it does |
| --- | --- |
${commands.map(([command, what]) => `| \`${command}\` | ${what} |`).join("\n")}

Run \`npm run typecheck\`, \`npm run lint\` and \`npm test\` after every change.

## Files

${files.join("\n")}
${devtools}`
}

const plugins = {
  app: "adeptus({ devtools: true })",
  static: 'adeptus({ output: "static" })',
  spa: 'adeptus({ output: "spa", devtools: true })',
  cloudflare: 'adeptus({ adapter: "cloudflare", devtools: true }), cloudflare()',
}

async function options() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      template: { type: "string" },
      core: { type: "string", default: pkg.version },
    },
  })
  if (values.help) {
    console.log(usage)
    return
  }
  if (positionals.length > 1) throw new Error(usage)
  let [folder] = positionals
  let { template } = values
  if (stdin.isTTY && (!folder || !template)) {
    const prompt = createInterface({ input: stdin, output: stdout })
    try {
      if (!folder) folder = (await prompt.question("Project folder (my-app) ")).trim() || "my-app"
      if (!template) template = (await prompt.question("Template (app, static, spa, cloudflare) [app] ")).trim()
    } finally {
      prompt.close()
    }
  }
  if (!folder?.trim()) throw new Error(usage)
  template ||= "app"
  if (!Object.hasOwn(plugins, template)) throw new Error("Choose app, static, spa or cloudflare for --template.")
  return { folder: resolve(folder), template, core: values.core }
}

/** The framework's practices, and the controls of the templates that install @adeptus/ui. */
const lint = (
  template,
) => `  // Pages follow the framework's practices${inspected(template) ? " and draw their controls with @adeptus/ui" : ""}.
  lint: {
    jsPlugins: ["@adeptus/core/lint"${inspected(template) ? ', "@adeptus/ui/lint"' : ""}],
    overrides: [
      {
        files: ["src/**"],
        excludeFiles: ["src/**/*.test.ts"],
        rules: ${
          inspected(template)
            ? `{
          ...recommended,
          "adeptus-dom/no-raw-control": "error",
          "adeptus-dom/no-imperative-dom": "error",
        }`
            : "recommended"
        },
      },
    ],
  },
`

function viteConfig(template) {
  const worker = template === "cloudflare" ? 'import { cloudflare } from "@cloudflare/vite-plugin"\n' : ""
  return `import { defineConfig } from "vite-plus"
import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"
${worker}
export default defineConfig({
  plugins: [
    ${plugins[template]},
  ],
${lint(template)}})
`
}

/** The framework packages a project installs, by name: one version from npm, or
 * local archives that sit next to each other, as `npm pack` writes them. */
function frameworkSources(template, core) {
  const names = inspected(template) ? ["core", "ui", "devtools"] : ["core"]
  if (!core.endsWith(".tgz")) {
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(core)) {
      throw new Error("Pass a version like " + pkg.version + " or an .tgz file for --core.")
    }
    return names.map((name) => ({ name, range: core }))
  }
  return names.map((name) => {
    const archive = join(dirname(core), basename(core).replace("adeptus-core-", "adeptus-" + name + "-"))
    if (!existsSync(archive)) throw new Error("Put " + basename(archive) + " next to " + basename(core) + ".")
    return { name, range: "file:./adeptus-" + name + ".tgz", archive }
  })
}

function manifest(name, template, sources) {
  const range = Object.fromEntries(sources.map((source) => [source.name, source.range]))
  const scripts = {
    prepare: "adeptus init --optional",
    dev: "vp dev",
    build: "vp build",
    preview: "vp preview",
    typecheck: "tsc --noEmit",
    lint: "vp lint src",
    test: "vp test run",
  }
  if (serverCode(template)) scripts.typecheck = "adeptus sync && tsc --noEmit"
  // Vitest is the one Vite+ runs: @effect/vitest registers its tests with that copy.
  const dependencies = { "@adeptus/core": range.core, effect: "4.2.2" }
  const devDependencies = {
    "@effect/vitest": "4.2.2",
    "@types/node": "^24.12.0",
    typescript: "7.0.2",
    vite: "npm:@voidzero-dev/vite-plus-core@8.4.5000",
    "vite-plus": "1.12.0",
    vitest: "5.1.2",
  }
  if (inspected(template)) {
    devDependencies["@adeptus/devtools"] = range.devtools
    dependencies["@adeptus/ui"] = range.ui
  }
  if (template === "app") scripts.start = "node dist/server/start.mjs"
  if (template === "cloudflare") {
    scripts.deploy = "vp build && cf deploy --prebuilt"
    devDependencies["@cloudflare/vite-plugin"] = "2.0.0-rc.10"
    devDependencies.cf = "1.0.0-rc.9"
  }
  return {
    name,
    private: true,
    type: "module",
    engines: { node: nodeRange(template) },
    scripts,
    dependencies,
    devDependencies,
    // One Vite and one Vitest in the whole tree: @effect/vitest imports "vitest" itself,
    // and a second copy would take the tests it declares where `vp test` never looks.
    overrides: { vite: "$vite", vitest: "$vitest" },
  }
}

function create({ folder, template, core }) {
  const existing = lstatSync(folder, { throwIfNoEntry: false })
  if (existing && (!existing.isDirectory() || readdirSync(folder).length)) {
    throw new Error("Choose a new or empty folder. " + folder + " already exists.")
  }
  const name = basename(folder)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 63)
    .replace(/^-|-$/g, "")
  if (!name) throw new Error("Use a project name with at least one letter or number.")

  const read = (file) => readFileSync(new URL("./templates/" + file, import.meta.url), "utf8")
  const sources = frameworkSources(template, core)
  const skillNames = ["core", "data", "fullstack", "interactions", "routing", "verify", "ui"]
  const ignores = [".agents", ".claude"].flatMap((agent) =>
    skillNames.flatMap((name) => {
      const dir = "/" + agent + "/skills/"
      // Git treats Windows junctions as directories. Reserve only the generated skill names.
      return [dir + "adeptus-" + name, dir + ".adeptus-" + name + ".target"]
    }),
  )
  const files = {
    "README.md": readme(name, template),
    "AGENTS.md": agentGuide(template),
    "CLAUDE.md": "@AGENTS.md\n",
    "vite.config.ts": viteConfig(template),
    "tsconfig.json": read("tsconfig.json"),
    "src/app.ts": read("src/app.ts"),
    "src/app.test.ts": read("src/app.test.ts"),
    ...(template === "spa" ? {} : { "src/server.test.ts": read("src/server.test.ts") }),
    "src/style.css": read("src/style.css"),
    ".gitignore": ignores.join("\n") + "\nnode_modules/\ndist/\n.vp/\n.cloudflare/\nsrc/.adeptus/\n.env*\n",
  }
  if (inspected(template)) {
    const mcp = { mcpServers: { adeptus: { type: "http", url: "http://localhost:5173/__adeptus/mcp" } } }
    files[".mcp.json"] = JSON.stringify(mcp, null, 2) + "\n"
  }
  if (serverCode(template)) files["src/app.server.ts"] = read("src/app.server.ts")
  if (template === "static") {
    files["src/app.ts"] +=
      "\nexport const pagePaths = [app.href(home), ...trails.map(name => app.href(trail, { name }))]\n"
  }
  if (template === "cloudflare") {
    files["worker.ts"] = read("worker.ts.template")
    files["cloudflare.config.ts"] = read("cloudflare.config.ts").replace("adeptus-project", name)
    files["index.html"] = read("index.html")
  }
  for (const { name, archive } of sources) {
    if (archive) files["adeptus-" + name + ".tgz"] = readFileSync(archive)
  }
  files["package.json"] = JSON.stringify(manifest(name, template, sources), null, 2) + "\n"

  mkdirSync(folder, { recursive: true })
  mkdirSync(resolve(folder, "src"))
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(resolve(folder, file), content, { flag: "wx" })
  }
  const path = relative(process.cwd(), folder) || "."
  console.log(`Created ${name} in ${folder}. Next:

  cd ${/[\s"'$]/.test(path) ? JSON.stringify(path) : path}
  npm install
  npm run dev

Coding agents start from AGENTS.md.`)
}

try {
  const project = await options()
  if (project) create(project)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
