import { chromium, firefox, webkit } from "playwright"

// Keep the repo's two standard engines runnable with the normal Playwright install.
export const engines = process.env.QA_FIREFOX === "1" ? [webkit, firefox, chromium] : [webkit, chromium]
