import { Lyn } from "#lyn/index";
import type { ClientInfo } from "#lyn/features/feature";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";

const createApp = (key?: (request: Request, client: ClientInfo) => string | undefined) =>
  new Lyn({ ...TEST_LYN_CONFIG, rateLimit: { max: 2, key } }).get("/", () => "ok");

const from = (app: Lyn, ip: string) => app.handle(new Request("http://lyn.test/"), { ip });

const statusesFrom = async (app: Lyn, ips: string[]) => {
  const statuses: number[] = [];
  for (const ip of ips) statuses.push((await from(app, ip)).status);
  return statuses;
};

describe("[RATE-LIMIT] IPv6 clients", () => {
  it("[RATE-LIMIT/AC-1] counts addresses of one /64 together", async () => {
    const app = createApp();

    await from(app, "2001:db8:1:2::a");
    await from(app, "2001:db8:1:2::b");
    const limited = await from(app, "2001:db8:1:2:ffff:ffff:ffff:ffff");

    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
  });

  it("[RATE-LIMIT/AC-2] keeps separate counters for different /64 prefixes", async () => {
    const app = createApp();

    expect(await statusesFrom(app, ["2001:db8:1:2::1", "2001:db8:1:2::2", "2001:db8:1:3::1"])).toEqual([
      200, 200, 200,
    ]);
  });

  it("[RATE-LIMIT/AC-3] keys IPv4 and IPv4-mapped clients by their exact IPv4 address", async () => {
    const app = createApp();

    expect(await statusesFrom(app, ["203.0.113.1", "203.0.113.2", "::ffff:203.0.113.3"])).toEqual([
      200, 200, 200,
    ]);
    expect(await statusesFrom(app, ["::ffff:203.0.113.1", "203.0.113.1"])).toEqual([200, 429]);
  });

  it("[RATE-LIMIT/AC-4] treats compressed and expanded spellings of one /64 alike", async () => {
    const app = createApp();

    const statuses = await statusesFrom(app, ["2001:db8::1", "2001:0db8:0000:0000::2", "2001:DB8:0:0:1:2:3:4"]);

    expect(statuses).toEqual([200, 200, 429]);
  });

  it("[RATE-LIMIT/AC-5] gives a custom key the full IP", async () => {
    const seen: (string | undefined)[] = [];
    const app = createApp((_request, { ip }) => {
      seen.push(ip);
      return ip;
    });

    await from(app, "2001:db8:1:2::a");

    expect(seen).toEqual(["2001:db8:1:2::a"]);
  });
});

const DOCS_PAGE = `${import.meta.dir}/../docs/configuration/rate-limiting.md`;

it("[RATE-LIMIT/AC-6] the docs describe the /64 grouping", async () => {
  const docs = await Bun.file(DOCS_PAGE).text();

  expect(docs).toContain("/64");
  expect(docs).not.toContain("An IPv6 client can often switch between many addresses");
});
