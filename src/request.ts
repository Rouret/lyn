import {
  InternalServerError,
  InvalidHostError,
  isLynError,
  LynError,
  MethodNotAllowedError,
  NotFoundError,
  RequestTimeoutError,
  ValidationError,
} from "#lyn/error";
import { HTTP_STATUS } from "#lyn/http-status";
import {
  errorForLog,
  REQUEST_ID_HEADER,
  type RequestLogger,
} from "#lyn/request-log";
import type {
  AnyMiddleware,
  AnyRoute,
  RequestContext,
  RouteHandlerBodyResponse,
  SetDefinition,
} from "#lyn/types";
import { formatAllowHeader, IMPLICIT_METHOD } from "#lyn/http-method";
import { readJsonBody } from "#lyn/body";
import { LynConfigError } from "#lyn/config-error";
import { coerceParams } from "#lyn/params";
import { readQuery } from "#lyn/query";
import type { RouteMatch } from "#lyn/router";
import type { Authenticate, Authorize, ClientInfo } from "#lyn/features/feature";
import { getDefaultStatusFromMethod } from "#lyn/utils";
import { isStrictNodeEnv } from "#lyn/node-env";
import { ZodArray, type ZodObject, type ZodSafeParseResult, type ZodType } from "zod";
import { unwrapField } from "#lyn/coerce";

/*
 Request -> handleRouteMatch -> 404 / 405 / OPTIONS ---------------------> Response
                    |                                                   ^
                    -> handleRequestLifecycle:                          |
                         authenticate -> middlewares ---------------->  |
                         handleRequest -> handler -> handleResponse ----|
                           | (on error)                                 |
                           -> handleError ------------------------------
 */

const CONTENT_TYPE_HEADER = "content-type";

/**
 * HEAD answers keep the GET headers, 204 answers lose their Content-Type; neither has a body.
 * `Bun.serve` drops those bodies itself, `handle()` does not.
 */
export const withoutForbiddenBody = (request: Request, response: Response): Response => {
  const isNoContent = response.status === HTTP_STATUS.NO_CONTENT;
  if (request.method !== IMPLICIT_METHOD.HEAD && !isNoContent) return response;
  if (response.body === null && !(isNoContent && response.headers.has(CONTENT_TYPE_HEADER)))
    return response;

  void response.body?.cancel();
  const headers = new Headers(response.headers);
  if (isNoContent) headers.delete(CONTENT_TYPE_HEADER);
  return new Response(null, { status: response.status, statusText: response.statusText, headers });
};

export type RouteGuards = { authenticate: Authenticate; authorize?: Authorize };

type RequestDispatch = {
  request: Request;
  pathname: string;
  match: RouteMatch;
  log: RequestLogger;
  requestId: string;
  securityHeaders: SecurityHeaders;
  appContext: Record<string, unknown>;
  guards: RouteGuards | undefined;
  client: ClientInfo;
  mapError: (error: unknown) => LynError | Response | undefined;
  maxBodyBytes: number;
  requestTimeoutMs: number;
};

export const handleRouteMatch = ({
  request,
  pathname,
  match,
  log,
  requestId,
  securityHeaders,
  appContext,
  guards,
  client,
  mapError,
  maxBodyBytes,
  requestTimeoutMs,
}: RequestDispatch): Promise<Response> | Response => {
  switch (match.status) {
    case "found":
      return handleRequestLifecycle(request, match.route, match.params, {
        log,
        requestId,
        securityHeaders,
        appContext,
        guards,
        client,
        mapError,
        maxBodyBytes,
        requestTimeoutMs,
      });
    case "method_not_allowed":
      if (request.method === IMPLICIT_METHOD.OPTIONS) {
        return new Response(null, {
          status: HTTP_STATUS.NO_CONTENT,
          headers: {
            ...requestHeaders(requestId, securityHeaders),
            Allow: formatAllowHeader(match.allowedMethods),
          },
        });
      }
      return handleError(
        new MethodNotAllowedError(request.method, pathname, match.allowedMethods),
        requestId,
        securityHeaders
      );
    case "not_found":
      return handleError(new NotFoundError(request.method, pathname), requestId, securityHeaders);
  }
};

const handleRequestLifecycle = (
  request: Request,
  route: AnyRoute,
  params: Record<string, string>,
  {
    log,
    requestId,
    securityHeaders,
    appContext,
    guards,
    client,
    mapError,
    maxBodyBytes,
    requestTimeoutMs,
  }: Omit<RequestDispatch, "request" | "pathname" | "match">
): Response | Promise<Response> => {
  const set = new ResponseSet(getDefaultStatusFromMethod(route.method));
  const responseSchema = route.validation?.response;
  const send = (body: RouteHandlerBodyResponse) =>
    handleResponse(body, ResponseSet.headersOf(set), set.status, requestId, securityHeaders);
  const respond = (body: RouteHandlerBodyResponse) => {
    if (!responseSchema || body instanceof Response) return send(body);
    const result: ZodSafeParseResult<RouteHandlerBodyResponse> = responseSchema.safeParse(body);
    if (result.success) return send(result.data);
    // Issue messages and inputs can hold the response values: only their place is logged.
    const issues = result.error.issues.map(({ path, code }) => ({ path, code }));
    log.error({ issues }, "Handler response does not match its schema");
    return handleError(new InternalServerError(), requestId, securityHeaders);
  };
  const abort = createRequestAbort(request);
  const failWith = (error: unknown) =>
    handleLifecycleError(error, { log, mapError, requestId, securityHeaders });

  const guard = route.validation?.auth;
  const authorizeGuard = guards?.authorize;
  const authorize =
    guard !== undefined && authorizeGuard
      ? (context: Record<string, unknown>) => authorizeGuard(request, guard, context)
      : undefined;
  const runRequest = (context: Record<string, unknown>) =>
    handleRequest(
      request,
      params,
      route,
      { set, abort, appContext: context, client, authorize },
      maxBodyBytes
    );
  const middlewares = route.middlewares;
  const runRoute = middlewares
    ? (context: Record<string, unknown>) =>
        runMiddlewares(middlewares, context, {
          request,
          set,
          abort,
          client,
          signedOut: guards && guard === undefined ? NO_SESSION : undefined,
        }).then((result) => (result instanceof Response ? result : runRequest(result)))
    : runRequest;

  try {
    const pendingBody =
      guard === undefined || !guards
        ? runRoute(appContext)
        : guards.authenticate(request, guard, set).then((session) =>
            runRoute({ ...appContext, ...session })
          );
    if (!isPromiseLike(pendingBody)) return respond(pendingBody);

    return withTimeout(pendingBody, requestTimeoutMs, abort)
      .then(respond)
      .catch(failWith);
  } catch (error: unknown) {
    return failWith(error);
  }
};

class ResponseSet implements SetDefinition {
  #headers: Headers | undefined;

  constructor(public status: number) {}

  get headers(): Headers {
    return (this.#headers ??= new Headers());
  }

  set headers(replaced: Headers) {
    this.#headers = replaced;
  }

  static headersOf(set: ResponseSet): Headers | undefined {
    return set.#headers;
  }
}

const handleLifecycleError = (
  error: unknown,
  {
    log,
    mapError,
    requestId,
    securityHeaders,
  }: Pick<RequestDispatch, "log" | "mapError" | "requestId" | "securityHeaders">
): Response => {
  if (isLynError(error)) return handleError(error, requestId, securityHeaders);
  const mappedError = mapError(error);
  if (mappedError instanceof Response) {
    log.info({ status: mappedError.status }, "Handler error mapped to a response");
    return passResponse(mappedError, undefined, requestId, securityHeaders);
  }
  if (mappedError) {
    log.warn(errorForLog(error), `Handler error mapped to ${mappedError.code}`);
    return handleError(mappedError, requestId, securityHeaders);
  }
  log.error(errorForLog(error), "Unhandled error in route handler");
  return handleError(new InternalServerError(), requestId, securityHeaders);
};

const CONTENT_TYPE = {
  TEXT: "text/plain; charset=utf-8",
  JSON: "application/json",
} as const;
const SECONDS_PER_DAY = 24 * 60 * 60;
const HSTS_MAX_AGE_SECONDS = 365 * SECONDS_PER_DAY;

export type SecurityHeaders = Readonly<Record<string, string>>;

const BROWSER_SECURITY_HEADERS: SecurityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};
const STRICT_SECURITY_HEADERS: SecurityHeaders = {
  ...BROWSER_SECURITY_HEADERS,
  "Strict-Transport-Security": `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains`,
};

export const securityHeadersFor = (nodeEnv: string): SecurityHeaders =>
  isStrictNodeEnv(nodeEnv) ? STRICT_SECURITY_HEADERS : BROWSER_SECURITY_HEADERS;

const defaultContentType = (body: RouteHandlerBodyResponse) => {
  if (body === undefined) return undefined;
  return typeof body === "string" ? CONTENT_TYPE.TEXT : CONTENT_TYPE.JSON;
};

const requestHeaders = (
  requestId: string,
  securityHeaders: SecurityHeaders
): Record<string, string> => ({
  ...securityHeaders,
  [REQUEST_ID_HEADER]: requestId,
});

const addRequestHeaders = (
  headers: Headers,
  requestId: string,
  securityHeaders: SecurityHeaders
): Headers => {
  headers.set(REQUEST_ID_HEADER, requestId);
  for (const name in securityHeaders)
    if (!headers.has(name)) headers.set(name, securityHeaders[name]!);
  return headers;
};

const responseHeaders = (
  handlerHeaders: Headers | undefined,
  contentType: string | undefined,
  requestId: string,
  securityHeaders: SecurityHeaders
): Headers | Record<string, string> => {
  if (!handlerHeaders) {
    const headers = requestHeaders(requestId, securityHeaders);
    if (contentType) headers["Content-Type"] = contentType;
    return headers;
  }

  if (contentType && !handlerHeaders.has("Content-Type"))
    handlerHeaders.set("Content-Type", contentType);
  return addRequestHeaders(handlerHeaders, requestId, securityHeaders);
};

const SET_COOKIE_HEADER = "set-cookie";

// The returned Response may have immutable headers (Response.redirect, fetch), so it is rebuilt.
const passResponse = (
  response: Response,
  handlerHeaders: Headers | undefined,
  requestId: string,
  securityHeaders: SecurityHeaders
): Response => {
  const headers = new Headers(response.headers);
  for (const [name, value] of handlerHeaders ?? []) {
    if (name === SET_COOKIE_HEADER) headers.append(name, value);
    else if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: addRequestHeaders(headers, requestId, securityHeaders),
  });
};

const handleResponse = (
  body: RouteHandlerBodyResponse,
  handlerHeaders: Headers | undefined,
  status: number,
  requestId: string,
  securityHeaders: SecurityHeaders
): Response => {
  if (body instanceof Response)
    return passResponse(body, handlerHeaders, requestId, securityHeaders);
  const init = {
    status,
    headers: responseHeaders(
      handlerHeaders,
      defaultContentType(body),
      requestId,
      securityHeaders
    ),
  };
  if (body === undefined) return new Response(null, init);
  if (typeof body === "string") return new Response(body, init);
  return Response.json(body, init);
};

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export const resolveRequestTimeoutMs = (value: number | undefined): number => {
  if (value === undefined) return DEFAULT_REQUEST_TIMEOUT_MS;
  if (!Number.isInteger(value) || value <= 0)
    throw new LynConfigError("server.requestTimeoutMs must be a positive integer");
  return value;
};

type RequestAbort = {
  readonly signal: AbortSignal;
  abort: (reason: Error) => void;
};

const createRequestAbort = (request: Request): RequestAbort => {
  let controller: AbortController | undefined;
  let signal: AbortSignal | undefined;
  const timeoutController = () => (controller ??= new AbortController());

  return {
    get signal() {
      signal ??= AbortSignal.any([request.signal, timeoutController().signal]);
      return signal;
    },
    abort: (reason) => timeoutController().abort(reason),
  };
};

export const isPromiseLike = <T>(value: T | PromiseLike<T>): value is PromiseLike<T> =>
  typeof (value as PromiseLike<T> | null | undefined)?.then === "function";

const withTimeout = async <T>(
  work: PromiseLike<T>,
  timeoutMs: number,
  abort: RequestAbort
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new RequestTimeoutError();
      abort.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const dataOrThrow = <T>(result: ZodSafeParseResult<T>): T => {
  if (!result.success) throw new ValidationError(result.error);
  return result.data;
};

const REFINEMENT_CHECK = "custom";

const hasRefinement = (schema: ZodType) =>
  (schema._zod.def.checks ?? []).some((check) => check._zod.def.check === REFINEMENT_CHECK);

const fieldHasRefinement = (field: ZodType): boolean => {
  const fieldType = unwrapField(field);
  return (
    hasRefinement(field) ||
    hasRefinement(fieldType) ||
    (fieldType instanceof ZodArray && fieldHasRefinement(fieldType.element as ZodType))
  );
};

const refinedSchemas = new WeakMap<ZodObject, boolean>();

// zod starts an async refinement inside safeParse and drops its promise, so a schema that may be async never runs sync.
const mayBeAsync = (schema: ZodObject) => {
  let refined = refinedSchemas.get(schema);
  if (refined === undefined) {
    refined =
      hasRefinement(schema) || Object.values(schema.shape).some((field) => fieldHasRefinement(field as ZodType));
    refinedSchemas.set(schema, refined);
  }
  return refined;
};

const validateFields = <T>(schema: ZodObject & ZodType<T>, input: unknown): T | Promise<T> =>
  mayBeAsync(schema)
    ? schema.safeParseAsync(input).then(dataOrThrow)
    : dataOrThrow(schema.safeParse(input));

type HandlerInput = {
  set: SetDefinition;
  abort: RequestAbort;
  appContext: Record<string, unknown>;
  client: ClientInfo;
  /** Guard checks on the validated context; `undefined` from it means granted with nothing to add. */
  authorize: ((context: Record<string, unknown>) => Promise<Record<string, unknown>> | undefined) | undefined;
};

type ValidatedInput = { body?: unknown; params?: unknown; query?: unknown };

const handleRequest = (
  request: Request,
  params: Record<string, string>,
  route: AnyRoute,
  input: HandlerInput,
  maxBodyBytes: number
): RouteHandlerBodyResponse | Promise<RouteHandlerBodyResponse> => {
  const bodySchema = route.validation?.body;
  if (!bodySchema) return runHandler(request, params, route, input, {});

  return readJsonBody(request, maxBodyBytes)
    .then((body) => bodySchema.safeParseAsync(body))
    .then((result) => runHandler(request, params, route, input, { body: dataOrThrow(result) }));
};

const runHandler = (
  request: Request,
  params: Record<string, string>,
  route: AnyRoute,
  input: HandlerInput,
  validatedInput: ValidatedInput
): RouteHandlerBodyResponse | Promise<RouteHandlerBodyResponse> => {
  const paramsSchema = route.validation?.params;
  if (!paramsSchema) {
    validatedInput.params = params;
    return validateQueryThenCall(request, route, input, validatedInput);
  }
  const validParams = validateFields(paramsSchema, coerceParams(params, paramsSchema));
  if (validParams instanceof Promise) {
    return validParams.then((resolvedParams) => {
      validatedInput.params = resolvedParams;
      return validateQueryThenCall(request, route, input, validatedInput);
    });
  }
  validatedInput.params = validParams;
  return validateQueryThenCall(request, route, input, validatedInput);
};

const validateQueryThenCall = (
  request: Request,
  route: AnyRoute,
  input: HandlerInput,
  validatedInput: ValidatedInput
): RouteHandlerBodyResponse | Promise<RouteHandlerBodyResponse> => {
  const querySchema = route.validation?.query;
  if (!querySchema) return authorizeThenCall(request, route, input, validatedInput);
  const { searchParams } = new URL(request.url);
  const validQuery = validateFields(querySchema, readQuery(searchParams, querySchema));
  if (validQuery instanceof Promise) {
    return validQuery.then((query) => {
      validatedInput.query = query;
      return authorizeThenCall(request, route, input, validatedInput);
    });
  }
  validatedInput.query = validQuery;
  return authorizeThenCall(request, route, input, validatedInput);
};

const authorizeThenCall = (
  request: Request,
  { handler }: AnyRoute,
  { set, abort, appContext, client, authorize }: HandlerInput,
  validatedInput: ValidatedInput
): RouteHandlerBodyResponse | Promise<RouteHandlerBodyResponse> => {
  const pendingGrant = authorize?.({ ...appContext, ...validatedInput });
  if (!pendingGrant) return handler(withRequest(appContext, request, set, abort, client, validatedInput));
  return pendingGrant.then((granted) =>
    handler(withRequest({ ...appContext, ...granted }, request, set, abort, client, validatedInput))
  );
};

// `signal` and `ip` stay getters: the signal is built, and the IP resolved, only when read.
const withRequest = (
  context: Record<string, unknown>,
  request: Request,
  set: SetDefinition,
  abort: RequestAbort,
  client: ClientInfo,
  validatedInput?: ValidatedInput
): RequestContext & Record<string, unknown> => ({
  ...context,
  request,
  set,
  get signal() {
    return abort.signal;
  },
  get ip() {
    return client.ip;
  },
  ...validatedInput,
});

const NO_SESSION = { user: null, session: null } as const;

type MiddlewareInput = Pick<HandlerInput, "set" | "abort" | "client"> & {
  request: Request;
  signedOut: typeof NO_SESSION | undefined;
};

const runMiddlewares = async (
  middlewares: readonly AnyMiddleware[],
  context: Record<string, unknown>,
  { request, set, abort, client, signedOut }: MiddlewareInput
): Promise<Record<string, unknown> | Response> => {
  let extended = context;
  for (const middleware of middlewares) {
    const added = await middleware(withRequest({ ...signedOut, ...extended }, request, set, abort, client));
    if (added instanceof Response) return added;
    if (added) extended = { ...extended, ...added };
  }
  return extended;
};

export const pathnameOf = (url: string): string => {
  const start = url.indexOf("/", url.indexOf("//") + 2);
  if (start === -1) return "/";
  const query = url.indexOf("?", start);
  const fragment = url.indexOf("#", start);
  const end = Math.min(
    query === -1 ? url.length : query,
    fragment === -1 ? url.length : fragment
  );
  return url.slice(start, end);
};

export const invalidHostResponse = (
  requestId: string,
  securityHeaders: SecurityHeaders
): Response => handleError(new InvalidHostError(), requestId, securityHeaders);

export const handleError = (
  error: LynError,
  requestId: string,
  securityHeaders: SecurityHeaders
): Response => {
  const headers = new Headers(error.headers);
  // Response.json would label it "application/json;charset=utf-8", unlike successes.
  if (!headers.has("Content-Type")) headers.set("Content-Type", CONTENT_TYPE.JSON);
  return Response.json(
    {
      code: error.code,
      message: error.message,
      cause: error.cause,
    },
    {
      status: error.status,
      headers: addRequestHeaders(headers, requestId, securityHeaders),
    }
  );
};
