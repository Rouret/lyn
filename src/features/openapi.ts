import { unwrapField } from "#lyn/coerce";
import { LynConfigError } from "#lyn/config-error";
import type { AuthGuard, AuthRuntime, LynAuthDefinition } from "#lyn/features/auth";
import type { FeatureDefinition, FeatureRoute } from "#lyn/features/feature";
import { HTTP_STATUS } from "#lyn/http-status";
import type { AnyRoute } from "#lyn/types";
import { getDefaultStatusFromMethod } from "#lyn/utils";
import z, { type ZodType } from "zod";

export type OpenApiConfig = {
  /** Where the document is served. @default "/openapi.json" */
  path?: string;
  /** The API's name and version, shown by documentation tools. */
  info: { title: string; version: string };
  /** Where a documentation page rendering the document is served, e.g. "/docs". Off by default. */
  ui?: string;
};

type JsonSchema = Record<string, unknown>;
type Parameter = {
  name: string;
  in: "path" | "query";
  required: boolean;
  schema: JsonSchema;
};
type OperationResponse = { description: string; content?: { [JSON_MEDIA_TYPE]: { schema: JsonSchema } } };
type SecurityRequirement = Record<string, string[]>;
type Operation = {
  parameters?: Parameter[];
  requestBody?: { required: true; content: { [JSON_MEDIA_TYPE]: { schema: JsonSchema } } };
  responses: Record<string, OperationResponse>;
  security?: SecurityRequirement[];
};
type SecuritySchemes = Record<string, JsonSchema>;

const OPENAPI_VERSION = "3.1.0";
const DEFAULT_PATH = "/openapi.json";
const JSON_MEDIA_TYPE = "application/json";
const SUCCESS_DESCRIPTION = "Success";
const PATH_PARAM = /:([^/]+)/g;
const WILDCARD_SEGMENT = /\/\*$/;
const WILDCARD_PARAM = "wildcard";
const UNTYPED_PATH_PARAM: JsonSchema = { type: "string" };
const LYN_ERROR_SCHEMA_NAME = "LynError";
const LYN_ERROR_SCHEMA: JsonSchema = {
  type: "object",
  properties: { code: { type: "string" }, message: { type: "string" }, cause: {} },
  required: ["code", "message"],
};
const SESSION_COOKIE_SCHEME = "sessionCookie";
const BEARER_SCHEME = "bearerAuth";
const API_KEY_SCHEME = "apiKey";
const PLUGIN_ID = { bearer: "bearer", apiKey: "api-key" } as const;
const SCALAR_SCRIPT = {
  src: "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.88.1/dist/browser/standalone.js",
  integrity: "sha384-/+P8jAh6vXrxoFm7hw4aezGHEyd1vRk5Q6zlQPwIkx+pM359uX7HyU9Js/ZnaqQb",
} as const;
// Scalar's bundle injects style elements and style attributes, hence 'unsafe-inline' for styles only.
const PAGE_CSP_DIRECTIVES = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
];
// An empty requirement lets the client call without credentials.
const ANONYMOUS: SecurityRequirement = {};

const errorResponse = (description: string): OperationResponse => ({
  description,
  content: {
    [JSON_MEDIA_TYPE]: { schema: { $ref: `#/components/schemas/${LYN_ERROR_SCHEMA_NAME}` } },
  },
});
const ERROR_RESPONSES = {
  [HTTP_STATUS.BAD_REQUEST]: errorResponse("Invalid request"),
  [HTTP_STATUS.UNAUTHORIZED]: errorResponse("Not signed in"),
  [HTTP_STATUS.FORBIDDEN]: errorResponse("Not allowed"),
  [HTTP_STATUS.NOT_FOUND]: errorResponse("Organization not found, or not a member"),
};

const toJsonSchema = (schema: ZodType, io: "input" | "output" = "input"): JsonSchema =>
  z.toJSONSchema(schema, { io, unrepresentable: "any" });

const toOpenApiPath = (path: string) =>
  path.replace(PATH_PARAM, "{$1}").replace(WILDCARD_SEGMENT, `/{${WILDCARD_PARAM}}`);

const pathParameters = (route: AnyRoute): Parameter[] => {
  const shape: Record<string, ZodType> = route.validation?.params?.shape ?? {};
  const names = [...route.path.matchAll(PATH_PARAM)].map(([, name = ""]) => name);
  if (WILDCARD_SEGMENT.test(route.path)) names.push(WILDCARD_PARAM);
  return names.map((name) => {
    const field = shape[name];
    return {
      name,
      in: "path",
      required: true,
      schema: field ? toJsonSchema(field) : UNTYPED_PATH_PARAM,
    };
  });
};

const queryParameters = (route: AnyRoute): Parameter[] => {
  const shape: Record<string, ZodType> = route.validation?.query?.shape ?? {};
  return Object.entries(shape).map(([name, field]) => {
    return {
      name,
      in: "query",
      required: unwrapField(field) === field,
      schema: toJsonSchema(field),
    };
  });
};

const hasSchema = (route: AnyRoute) =>
  Boolean(route.validation?.body || route.validation?.params || route.validation?.query);

// "optional" never answers 401 or 403: a missing or cross-origin session runs the handler signed out.
const errorResponsesOf = (route: AnyRoute) => {
  const guard: AuthGuard | undefined = route.validation?.auth;
  const isEnforced = guard !== undefined && guard !== "optional";
  return {
    ...(hasSchema(route) && { [HTTP_STATUS.BAD_REQUEST]: ERROR_RESPONSES[HTTP_STATUS.BAD_REQUEST] }),
    ...(isEnforced && {
      [HTTP_STATUS.UNAUTHORIZED]: ERROR_RESPONSES[HTTP_STATUS.UNAUTHORIZED],
      [HTTP_STATUS.FORBIDDEN]: ERROR_RESPONSES[HTTP_STATUS.FORBIDDEN],
    }),
    ...(typeof guard === "object" &&
      "organization" in guard && { [HTTP_STATUS.NOT_FOUND]: ERROR_RESPONSES[HTTP_STATUS.NOT_FOUND] }),
  };
};

const securityOf = (route: AnyRoute, schemes: SecuritySchemes): SecurityRequirement[] | undefined => {
  const guard: AuthGuard | undefined = route.validation?.auth;
  if (guard === undefined) return undefined;
  const requirements = Object.keys(schemes).map((name) => ({ [name]: [] }));
  return guard === "optional" ? [...requirements, ANONYMOUS] : requirements;
};

const operationOf = (route: AnyRoute, schemes: SecuritySchemes): Operation => {
  const parameters = [...pathParameters(route), ...queryParameters(route)];
  const body: ZodType | undefined = route.validation?.body;
  const response: ZodType | undefined = route.validation?.response;
  const security = securityOf(route, schemes);
  return {
    ...(parameters.length > 0 && { parameters }),
    ...(body && {
      requestBody: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: toJsonSchema(body) } },
      },
    }),
    responses: {
      [getDefaultStatusFromMethod(route.method)]: {
        description: SUCCESS_DESCRIPTION,
        ...(response && { content: { [JSON_MEDIA_TYPE]: { schema: toJsonSchema(response, "output") } } }),
      },
      ...errorResponsesOf(route),
    },
    ...(security && { security }),
  };
};

const securitySchemesOf = async (
  auth: AuthRuntime,
  apiKeyHeaders: readonly string[]
): Promise<SecuritySchemes> => {
  const context = await auth.$context;
  const pluginIds = new Set(context.options.plugins?.map((plugin) => plugin.id));
  const apiKeySchemes = pluginIds.has(PLUGIN_ID.apiKey)
    ? apiKeyHeaders.map((header) => [
        apiKeyHeaders.length === 1 ? API_KEY_SCHEME : `${API_KEY_SCHEME}-${header}`,
        { type: "apiKey", in: "header", name: header },
      ])
    : [];
  return {
    [SESSION_COOKIE_SCHEME]: {
      type: "apiKey",
      in: "cookie",
      name: context.authCookies.sessionToken.name,
    },
    ...(pluginIds.has(PLUGIN_ID.bearer) && { [BEARER_SCHEME]: { type: "http", scheme: "bearer" } }),
    ...Object.fromEntries(apiKeySchemes),
  };
};

const buildDocument = (
  info: OpenApiConfig["info"],
  routes: readonly AnyRoute[],
  securitySchemes: SecuritySchemes | undefined
) => {
  const paths: Record<string, Record<string, Operation>> = {};
  for (const route of routes) {
    const pathItem = (paths[toOpenApiPath(route.path)] ??= {});
    pathItem[route.method.toLowerCase()] = operationOf(route, securitySchemes ?? {});
  }
  return {
    openapi: OPENAPI_VERSION,
    info,
    paths,
    components: {
      schemas: { [LYN_ERROR_SCHEMA_NAME]: LYN_ERROR_SCHEMA },
      ...(securitySchemes && { securitySchemes }),
    },
  };
};

const sha256Source = (text: string) =>
  `'sha256-${new Bun.CryptoHasher("sha256").update(text).digest("base64")}'`;

const documentationPage = (title: string, documentPath: string) => {
  const inlineScript = `Scalar.createApiReference('#app', { url: ${JSON.stringify(documentPath)}, withDefaultFonts: false })`;
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${Bun.escapeHTML(title)}</title>
</head>
<body>
<div id="app"></div>
<script src="${SCALAR_SCRIPT.src}" integrity="${SCALAR_SCRIPT.integrity}" crossorigin="anonymous"></script>
<script>${inlineScript}</script>
</body>
</html>
`;
  const csp = [
    `script-src ${SCALAR_SCRIPT.src} ${sha256Source(inlineScript)}`,
    ...PAGE_CSP_DIRECTIVES,
  ].join("; ");
  return { html, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp } };
};

export const openapiFeature: FeatureDefinition = (config) => {
  const openapi = config.openapi;
  if (!openapi) return undefined;
  const path = openapi.path ?? DEFAULT_PATH;
  const ui = openapi.ui;
  if (ui === path) throw new LynConfigError("openapi.ui must differ from openapi.path");
  const definition: LynAuthDefinition | undefined = config.auth;

  return {
    create: ({ context }) => {
      const userRoutes: AnyRoute[] = [];
      const auth = context.auth as AuthRuntime | undefined;
      let securitySchemes: Promise<SecuritySchemes> | undefined;
      const handler = async () => {
        if (auth && definition)
          securitySchemes ??= securitySchemesOf(auth, definition.apiKeyHeaders).catch((error: unknown) => {
            securitySchemes = undefined;
            throw error;
          });
        return buildDocument(openapi.info, userRoutes, await securitySchemes);
      };
      const routes: FeatureRoute[] = [{ method: "GET", path, handler }];
      if (ui !== undefined) {
        const page = documentationPage(openapi.info.title, path);
        routes.push({ method: "GET", path: ui, handler: () => new Response(page.html, { headers: page.headers }) });
      }
      return {
        routes,
        reservedPrefixes: routes.map((route) => route.path),
        onRoute: (route) => userRoutes.push(route),
      };
    },
  };
};
