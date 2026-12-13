export function requiredOrigin(name: string): string {
  const origin = process.env[name]
  if (!origin) throw new Error("Set " + name + " to your deployed Worker URL.")
  return new URL(origin).origin
}
