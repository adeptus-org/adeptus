/** happy-dom does not implement Window.isSecureContext. */
export const browserContext = (secure: boolean) => {
  Object.defineProperty(document.defaultView, "isSecureContext", { value: secure, configurable: true })
  return document
}
