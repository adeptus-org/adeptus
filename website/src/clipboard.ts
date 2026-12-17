// The copy buttons: each writes its text to the clipboard and says how that went in its
// live label for two seconds.

function announce(button: HTMLButtonElement, message: string, label: string) {
  const live = button.querySelector<HTMLElement>("[aria-live]")
  if (!live) return
  live.textContent = message
  window.setTimeout(() => {
    live.textContent = label
  }, 2000)
}

/** Copy a code block's text, or select it for the reader when the clipboard refuses. */
export async function copyCode(button: HTMLButtonElement) {
  const code = button.closest(".code-block, .install-command")?.querySelector("code")
  if (!code?.textContent) return
  const label = button.dataset.copyLabel ?? "Copy"
  try {
    await navigator.clipboard.writeText(code.textContent)
    announce(button, "Copied", label)
  } catch {
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    announce(button, "Text selected", label)
  }
}

/** Copy a guide as Markdown. */
export async function copyPage(button: HTMLButtonElement, markdown: string) {
  try {
    await navigator.clipboard.writeText(markdown)
    announce(button, "Copied", "Copy as markdown")
  } catch {
    announce(button, "Copy unavailable", "Copy as markdown")
  }
}
