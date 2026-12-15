import { effectSite, nextSite, remixSite } from "./servers.mjs"

const frameworks = {
  next: { label: "Next", create: nextSite, packages: ["next", "react"] },
  remix: { label: "Remix", create: remixSite, packages: ["remix"] },
}

export function comparison(name = "next") {
  if (!Object.hasOwn(frameworks, name)) throw new Error(`Unknown comparison target "${name}". Use next or remix.`)
  const { label, create, packages } = frameworks[name]
  return {
    name,
    label,
    packages,
    sites: [
      ["effect", effectSite],
      [name, create],
    ],
    report(kind) {
      return `docs/qa/${kind}${name === "next" ? "" : "-" + name}.json`
    },
  }
}
