import { createClientIpResolver } from "#lyn/client-ip";
import { Lyn } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";

const SOCKET_IP = "10.0.0.1";
const socketIp = () => SOCKET_IP;
const requestWith = (headers: Record<string, string>) =>
  new Request("http://localhost/", { headers });

describe("createClientIpResolver", () => {
  it("uses the socket by default", () => {
    const resolve = createClientIpResolver();
    expect(resolve(requestWith({ "x-forwarded-for": "1.2.3.4" }), socketIp)).toBe(SOCKET_IP);
  });

  it.each([
    [1, "203.0.113.9, 198.51.100.1, 192.0.2.7", "192.0.2.7"],
    [2, "203.0.113.9, 198.51.100.1, 192.0.2.7", "198.51.100.1"],
    [2, "192.0.2.7", SOCKET_IP],
  ] as const)("x-forwarded-for with %i hop(s) reads %s", (hops, header, expected) => {
    const resolve = createClientIpResolver({ header: "x-forwarded-for", hops });
    expect(resolve(requestWith({ "x-forwarded-for": header }), socketIp)).toBe(expected);
  });

  it("reads a single-value header, falling back to the socket", () => {
    const resolve = createClientIpResolver({ header: "Fly-Client-IP" });
    expect(resolve(requestWith({ "fly-client-ip": " 203.0.113.9 " }), socketIp)).toBe("203.0.113.9");
    expect(resolve(requestWith({}), socketIp)).toBe(SOCKET_IP);
  });

  it.each([
    [{ header: "x-forwarded-for" }],
    [{ header: "x-forwarded-for", hops: 0 }],
    [{ header: " " }],
  ])("rejects %p", (config) => {
    expect(() => createClientIpResolver(config as never)).toThrow("server.clientIp");
  });
});

describe("ctx.ip", () => {
  it("is the ip passed to handle()", async () => {
    const app = new Lyn(TEST_LYN_CONFIG).get("/ip", ({ ip }) => ({ ip: ip ?? null }));

    const withIp = await app.handle(new Request("http://localhost/ip"), { ip: "203.0.113.1" });
    const withoutIp = await app.handle(new Request("http://localhost/ip"));

    expect(await withIp.json()).toEqual({ ip: "203.0.113.1" });
    expect(await withoutIp.json()).toEqual({ ip: null });
  });

  it("is the rate limit key", async () => {
    const app = new Lyn({ ...TEST_LYN_CONFIG, rateLimit: { max: 1 } }).get("/", () => "ok");
    const send = (ip: string) => app.handle(new Request("http://localhost/"), { ip });

    expect((await send("203.0.113.1")).status).toBe(200);
    expect((await send("203.0.113.1")).status).toBe(429);
    expect((await send("203.0.113.2")).status).toBe(200);
  });
});
