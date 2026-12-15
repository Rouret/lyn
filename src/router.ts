import { LynConfigError } from "#lyn/config-error";
import type { LynSupportedMethods, Route, RoutePath } from "#lyn/types";

type RouteParams = Record<string, string>;

type RegisteredRoute = {
  route: Route<any, any, any>;
  paramNames: string[];
};

type RouteNode = {
  staticChildren: Map<string, RouteNode>;
  paramChild: RouteNode | null;
  wildcardChild: RouteNode | null;
  routesByMethod: Map<LynSupportedMethods, RegisteredRoute>;
};

export type RouteMatch =
  | { status: "found"; route: Route<any, any, any>; params: RouteParams }
  | { status: "method_not_allowed"; allowedMethods: LynSupportedMethods[] }
  | { status: "not_found" };

const createNode = (): RouteNode => ({
  staticChildren: new Map(),
  paramChild: null,
  wildcardChild: null,
  routesByMethod: new Map(),
});

const splitPath = (path: string): string[] =>
  path.split("/").filter((segment) => segment !== "");

/** Compares whole segments: `/api/authors` is not under `/api/auth`. */
export const isUnderPrefix = (path: string, prefix: string) => {
  const pathSegments = splitPath(path);
  return splitPath(prefix).every((segment, index) => pathSegments[index] === segment);
};

const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

const assertValidPath = (path: RoutePath) => {
  if (path === "") throw new LynConfigError("Route path cannot be empty");
  if (!path.startsWith("/"))
    throw new LynConfigError(`Route path must start with "/": ${path}`);

  const segments = splitPath(path);
  const wildcardIndex = segments.indexOf("*");
  if (wildcardIndex !== -1 && wildcardIndex !== segments.length - 1)
    throw new LynConfigError(`Wildcard must be the last segment: ${path}`);
};

const assertParamsSchemaMatchesPath = (
  route: Route<any, any, any>,
  paramNames: string[]
) => {
  const schemaKeys = Object.keys(route.validation?.params?.shape ?? {});
  const unknownKeys = schemaKeys.filter((key) => !paramNames.includes(key));
  if (unknownKeys.length === 0) return;

  const quotedKeys = unknownKeys.map((key) => `"${key}"`).join(", ");
  const notParams =
    unknownKeys.length === 1 ? "which is not a param" : "which are not params";
  throw new LynConfigError(
    `Params schema of ${route.method} ${route.path} declares ${quotedKeys}, ${notParams} of the path`
  );
};

const findNode = (
  node: RouteNode,
  segments: string[],
  index: number,
  paramValues: string[]
): RouteNode | null => {
  const segment = segments[index];
  if (segment === undefined) {
    return node.routesByMethod.size > 0 ? node : node.wildcardChild;
  }

  const staticChild = node.staticChildren.get(segment);
  const staticMatch =
    staticChild && findNode(staticChild, segments, index + 1, paramValues);
  if (staticMatch) return staticMatch;

  if (node.paramChild) {
    paramValues.push(decodeSegment(segment));
    const paramMatch = findNode(node.paramChild, segments, index + 1, paramValues);
    if (paramMatch) return paramMatch;
    paramValues.pop();
  }

  return node.wildcardChild;
};

const NO_PARAMS: RouteParams = Object.freeze({});

export const createRouter = () => {
  const root = createNode();
  const staticNodes = new Map<string, RouteNode>();

  const add = (route: Route<any, any, any>) => {
    assertValidPath(route.path);

    let node = root;
    const paramNames: string[] = [];

    for (const segment of splitPath(route.path)) {
      if (segment === "*") {
        node = node.wildcardChild ??= createNode();
      } else if (segment.startsWith(":")) {
        paramNames.push(segment.slice(1));
        node = node.paramChild ??= createNode();
      } else {
        const child = node.staticChildren.get(segment) ?? createNode();
        node.staticChildren.set(segment, child);
        node = child;
      }
    }

    assertParamsSchemaMatchesPath(route, paramNames);

    if (node.routesByMethod.has(route.method))
      throw new LynConfigError(
        `Route ${route.method} ${route.path} is already registered`
      );

    node.routesByMethod.set(route.method, { route, paramNames });
    if (paramNames.length === 0 && !route.path.includes("*"))
      staticNodes.set(route.path, node);
  };

  const match = (method: string, pathname: string): RouteMatch => {
    const paramValues: string[] = [];
    const node =
      staticNodes.get(pathname) ??
      findNode(root, splitPath(pathname), 0, paramValues);
    if (!node) return { status: "not_found" };

    const routeMethod = method === "HEAD" ? "GET" : method;
    const registered = node.routesByMethod.get(routeMethod as LynSupportedMethods);
    if (!registered)
      return {
        status: "method_not_allowed",
        allowedMethods: [...node.routesByMethod.keys()],
      };

    const params =
      registered.paramNames.length === 0
        ? NO_PARAMS
        : Object.fromEntries(
            registered.paramNames.map((name, index) => [name, paramValues[index]!])
          );
    return { status: "found", route: registered.route, params };
  };

  return { add, match };
};
