import { Window } from "happy-dom"

// Parse only: these fixtures exercise the legacy DOM adapter and inspect HTTP bodies.
const window = new Window({
  settings: {
    disableCSSFileLoading: true,
    disableJavaScriptFileLoading: true,
    disableIframePageLoading: true,
  },
})
const parser = new window.DOMParser()

export function parseHTML(html: string): { document: Document } {
  return { document: parser.parseFromString(html, "text/html") as unknown as Document }
}
