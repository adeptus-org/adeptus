import { IncomingMessage } from "node:http"
import { Socket } from "node:net"
import { describe, expect, it } from "vitest"
import { refusal } from "../src/vite/LocalAccess"

const request = (remoteAddress: string, headers: Record<string, string>) => {
  const socket = new Socket()
  Object.defineProperty(socket, "remoteAddress", { value: remoteAddress })
  const message = new IncomingMessage(socket)
  message.headers = headers
  return message
}

describe("devtools bridge access", () => {
  it("answers this machine's own tools and pages", () => {
    expect(refusal(request("127.0.0.1", { host: "localhost:5173" }))).toBeNull()
    expect(refusal(request("::1", { host: "[::1]:5173", origin: "http://[::1]:5173" }))).toBeNull()
    expect(
      refusal(request("::ffff:127.0.0.1", { host: "app.localhost:5173", origin: "http://app.localhost:5173" })),
    ).toBeNull()
  })

  it("refuses other machines, proxies, rebound host names and other origins", () => {
    expect(refusal(request("192.168.1.20", { host: "localhost:5173" }))).toBe("remote")
    expect(refusal(request("127.0.0.1", { host: "localhost:5173", "x-forwarded-for": "10.0.0.2" }))).toBe("remote")
    expect(refusal(request("127.0.0.1", { host: "attacker.example:5173" }))).toBe("host")
    expect(refusal(request("127.0.0.1", { host: "192.168.1.5:5173" }))).toBe("host")
    expect(refusal(request("127.0.0.1", {}))).toBe("host")
    expect(refusal(request("127.0.0.1", { host: "localhost:5173", origin: "http://localhost:3000" }))).toBe("origin")
    expect(refusal(request("127.0.0.1", { host: "localhost:5173", origin: "null" }))).toBe("origin")
    expect(refusal(request("127.0.0.1", { host: "localhost:5173", "sec-fetch-site": "cross-site" }))).toBe("origin")
  })
})
