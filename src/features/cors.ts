import { LynConfigError } from "#lyn/config-error";
import type { FeatureDefinition } from "#lyn/features/feature";
import { IMPLICIT_METHOD } from "#lyn/http-method";
import { HTTP_STATUS } from "#lyn/http-status";

export type CorsConfig = {
  /**
   * Origins allowed to call the API from a browser: `"*"` for any origin,
   * a list of exact origins, or a function deciding for each origin.
   */
  origin: "*" | string[] | ((origin: string) => boolean);
  /** Allow cookies and Authorization headers. Cannot be combined with `"*"`. */
  credentials?: boolean;
  /**
   * Request headers allowed in preflight. Defaults to the headers the
   * browser asks for. Required with `credentials`.
   */
  allowedHeaders?: string[];
  /** Response headers readable by the browser. */
  exposedHeaders?: string[];
  /** Seconds a browser may cache a preflight response. */
  maxAge?: number;
};

/** A `CorsConfig`, or a function building it from the parsed `app.env`. */
export type CorsOption<TEnv> = CorsConfig | ((env: TEnv) => CorsConfig);

const DEFAULT_MAX_AGE_SECONDS = 600;

const assertValidCorsConfig = (config: CorsConfig) => {
  if (config.origin === "*" && config.credentials)
    throw new LynConfigError(
      'CORS origin "*" cannot be used with credentials: list the allowed origins instead'
    );
  if (config.credentials && !config.allowedHeaders)
    throw new LynConfigError(
      "CORS credentials require allowedHeaders: list the request headers the browser may send"
    );
};

// Keyed by the app's env object: the cors and auth features both resolve it, the user function runs once.
const resolvedCorsConfigs = new WeakMap<object, CorsConfig>();

export const resolveCorsConfig = <TEnv extends object>(
  cors: CorsOption<TEnv>,
  env: TEnv
): CorsConfig => {
  const cached = resolvedCorsConfigs.get(env);
  if (cached) return cached;
  const config = typeof cors === "function" ? cors(env) : cors;
  assertValidCorsConfig(config);
  resolvedCorsConfigs.set(env, config);
  return config;
};

const isOriginAllowed = (config: CorsConfig, origin: string): boolean => {
  if (config.origin === "*") return true;
  if (Array.isArray(config.origin)) return config.origin.includes(origin);
  return config.origin(origin);
};

export const isPreflightRequest = (request: Request) =>
  request.method === IMPLICIT_METHOD.OPTIONS && request.headers.has("Access-Control-Request-Method");

const isPreflight = (request: Request, response: Response) =>
  isPreflightRequest(request) && response.status === HTTP_STATUS.NO_CONTENT;

const setPreflightHeaders = (
  request: Request,
  response: Response,
  config: CorsConfig
) => {
  const { headers } = response;
  headers.set("Access-Control-Allow-Methods", headers.get("Allow") ?? "");

  const allowedHeaders =
    config.allowedHeaders?.join(", ") ??
    request.headers.get("Access-Control-Request-Headers");
  if (allowedHeaders) headers.set("Access-Control-Allow-Headers", allowedHeaders);

  headers.set(
    "Access-Control-Max-Age",
    String(config.maxAge ?? DEFAULT_MAX_AGE_SECONDS)
  );
};

const applyCors = (
  request: Request,
  response: Response,
  config: CorsConfig
): Response => {
  const { headers } = response;
  if (config.origin !== "*") headers.append("Vary", "Origin");

  const origin = request.headers.get("Origin");
  if (!origin || !isOriginAllowed(config, origin)) return response;

  headers.set(
    "Access-Control-Allow-Origin",
    config.origin === "*" ? "*" : origin
  );
  if (config.credentials)
    headers.set("Access-Control-Allow-Credentials", "true");

  if (isPreflight(request, response)) {
    setPreflightHeaders(request, response, config);
  } else if (config.exposedHeaders?.length) {
    headers.set("Access-Control-Expose-Headers", config.exposedHeaders.join(", "));
  }

  return response;
};

export const corsFeature: FeatureDefinition = ({ cors }) => {
  if (!cors) return undefined;
  return {
    create: ({ app }) => {
      const config = resolveCorsConfig(cors, app);
      return { onResponse: (request, response) => applyCors(request, response, config) };
    },
  };
};
