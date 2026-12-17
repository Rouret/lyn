import { LynConfigError } from "#lyn/config-error";
export type ClientIpConfig =
  | "socket"
  | { header: "x-forwarded-for"; hops: number }
  | { header: "fly-client-ip" | "cf-connecting-ip" | "x-real-ip" | (string & {}) };

type SocketIp = () => string | undefined;

export type ClientIpResolver = (request: Request, socketIp: SocketIp) => string | undefined;

// Set by Lyn from the resolved client IP for better-auth: a client must never choose it.
export const CLIENT_IP_HEADER = "x-lyn-client-ip";

export const withoutClientIpHeader = (request: Request) => {
  if (!request.headers.has(CLIENT_IP_HEADER)) return request;
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  return new Request(request, { headers });
};

const FORWARDED_FOR_HEADER = "x-forwarded-for";

const fromSocket: ClientIpResolver = (_request, socketIp) => socketIp();

// Each proxy appends the address it received the request from: with n trusted
// proxies, the client is the n-th entry from the right. Fewer entries means the
// request skipped the proxies, so the socket address is the client.
const fromForwardedFor =
  (hops: number): ClientIpResolver =>
  (request, socketIp) => {
    const entries = (request.headers.get(FORWARDED_FOR_HEADER) ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    return entries[entries.length - hops] ?? socketIp();
  };

const fromHeader =
  (header: string): ClientIpResolver =>
  (request, socketIp) =>
    request.headers.get(header)?.trim() || socketIp();

export const createClientIpResolver = (config: ClientIpConfig = "socket"): ClientIpResolver => {
  if (config === "socket") return fromSocket;
  const header = config.header.trim().toLowerCase();
  if (header === "") throw new LynConfigError("server.clientIp.header must be a non-empty header name");
  if (header !== FORWARDED_FOR_HEADER) return fromHeader(header);

  const hops = "hops" in config ? config.hops : 0;
  if (!Number.isInteger(hops) || hops <= 0)
    throw new LynConfigError(
      "server.clientIp with x-forwarded-for needs hops: the number of proxies in front of the app (a positive integer)"
    );
  return fromForwardedFor(hops);
};
