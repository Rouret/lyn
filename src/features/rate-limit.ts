import { isIPv4, isIPv6 } from "node:net";
import { LynConfigError } from "#lyn/config-error";
import { TooManyRequestsError } from "#lyn/error";
import { isPreflightRequest } from "#lyn/features/cors";
import type { ClientInfo, FeatureDefinition } from "#lyn/features/feature";

export type RateLimitConfig = {
  /** Requests a client may send per window. */
  max: number;
  /**
   * Length of a window, in milliseconds.
   * @default 60000
   */
  windowMs?: number;
  /**
   * Identifies the client. Defaults to the IP of the TCP connection, which is
   * your proxy's behind a reverse proxy: an IPv4 address as is, an IPv6 one
   * grouped by its /64 prefix. `undefined` skips the limit.
   */
  key?: (request: Request, client: ClientInfo) => string | undefined | Promise<string | undefined>;
  /** Return `true` to let a request through without counting it. */
  skip?: (request: Request, client: ClientInfo) => boolean | Promise<boolean>;
};

type Window = { count: number; resetAt: number };

const DEFAULT_WINDOW_MS = 60_000;
const MS_PER_SECOND = 1000;
const MAX_CLIENTS_PER_GENERATION = 100_000;
const IPV6_HEXTET_COUNT = 8;
const IPV6_CLIENT_PREFIX_HEXTETS = 4;
const HEXTET_BITS = 16;
const IPV4_MAPPED_PREFIX = ["0", "0", "0", "0", "0", "ffff"];
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
const HEX_RADIX = 16;

const assertPositiveInteger = (value: number, name: string) => {
  if (!Number.isInteger(value) || value <= 0)
    throw new LynConfigError(`rateLimit.${name} must be a positive integer`);
};

// The URL parser canonicalizes IPv6: lowercase, no leading zeros, `::` compression, dotted IPv4 tail as hex.
const ipv6Hextets = (ipv6: string): string[] => {
  const canonical = new URL(`http://[${ipv6}]`).hostname.slice(1, -1);
  const [head = "", tail] = canonical.split("::");
  const headHextets = head ? head.split(":") : [];
  if (tail === undefined) return headHextets;
  const tailHextets = tail ? tail.split(":") : [];
  const zeros = Array<string>(IPV6_HEXTET_COUNT - headHextets.length - tailHextets.length).fill("0");
  return [...headHextets, ...zeros, ...tailHextets];
};

const ipv4FromHextets = (high: string, low: string) =>
  [high, low]
    .flatMap((hextet) => {
      const value = Number.parseInt(hextet, HEX_RADIX);
      return [value >> BYTE_BITS, value & BYTE_MASK];
    })
    .join(".");

// An IPv6 client usually owns a whole /64, so keying by full address lets it rotate past the limit.
const clientKeyOfIp = (ip: string) => {
  if (isIPv4(ip)) return ip;
  const withoutZone = ip.split("%")[0] ?? ip;
  if (!isIPv6(withoutZone)) return ip;
  const hextets = ipv6Hextets(withoutZone);
  const isIPv4Mapped = IPV4_MAPPED_PREFIX.every((hextet, index) => hextets[index] === hextet);
  const [high = "0", low = "0"] = hextets.slice(IPV4_MAPPED_PREFIX.length);
  if (isIPv4Mapped) return ipv4FromHextets(high, low);
  return `${hextets.slice(0, IPV6_CLIENT_PREFIX_HEXTETS).join(":")}::/${IPV6_CLIENT_PREFIX_HEXTETS * HEXTET_BITS}`;
};

const keyByIp = (_request: Request, { ip }: ClientInfo) => (ip === undefined ? undefined : clientKeyOfIp(ip));

// Dropping a whole generation avoids an O(n) sweep; the size cap bounds memory.
const createWindowStore = (windowMs: number) => {
  let current = new Map<string, Window>();
  let previous = new Map<string, Window>();
  let rotateAt = 0;

  const rotate = (now: number) => {
    const currentHasLiveWindows = now < rotateAt + windowMs;
    previous = currentHasLiveWindows ? current : new Map();
    current = new Map();
    rotateAt = now + windowMs;
  };

  return (clientKey: string, now: number): Window => {
    if (now >= rotateAt) rotate(now);
    const window = current.get(clientKey) ?? previous.get(clientKey);
    if (window && window.resetAt > now) {
      window.count++;
      return window;
    }
    if (current.size >= MAX_CLIENTS_PER_GENERATION) rotate(now);
    const freshWindow = { count: 1, resetAt: now + windowMs };
    current.set(clientKey, freshWindow);
    return freshWindow;
  };
};

const createRateLimiter = ({
  max,
  windowMs = DEFAULT_WINDOW_MS,
  key = keyByIp,
  skip,
}: RateLimitConfig) => {
  const countRequest = createWindowStore(windowMs);

  return async (request: Request, client: ClientInfo) => {
    if (isPreflightRequest(request)) return undefined;
    if (await skip?.(request, client)) return undefined;
    const clientKey = await key(request, client);
    if (clientKey === undefined) return undefined;

    const now = performance.now();
    const window = countRequest(clientKey, now);
    if (window.count <= max) return undefined;
    return new TooManyRequestsError(Math.ceil((window.resetAt - now) / MS_PER_SECOND));
  };
};

export const rateLimitFeature: FeatureDefinition = ({ rateLimit }) => {
  if (!rateLimit) return undefined;
  assertPositiveInteger(rateLimit.max, "max");
  if (rateLimit.windowMs !== undefined) assertPositiveInteger(rateLimit.windowMs, "windowMs");
  return {
    create: () => ({ onRequest: createRateLimiter(rateLimit) }),
  };
};
