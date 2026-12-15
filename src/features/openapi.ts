import { unwrapOptional } from "#lyn/coerce";
import type { FeatureDefinition } from "#lyn/features/feature";
import type { AnyRoute } from "#lyn/types";
import { getDefaultStatusFromMethod } from "#lyn/utils";
import z, { type ZodType } from "zod";

export type OpenApiConfig = {
  /** Where the document is served. @default "/openapi.json" */
  path?: string;
  /** The API's name and version, shown by documentation tools. */
  info: { title: string; version: string };
};

type JsonSchema = Record<string, unknown>;
type Parameter = {
  name: string;
  in: "path" | "query";
  required?: true;
  schema: JsonSchema;
};
type Operation = {
  parameters?: Parameter[];
  requestBody?: { required: true; content: { [JSON_MEDIA_TYPE]: { schema: JsonSchema } } };
  responses: Record<string, { description: string }>;
};

const OPENAPI_VERSION = "3.1.0";
const DEFAULT_PATH = "/openapi.json";
const JSON_MEDIA_TYPE = "application/json";
const SUCCESS_DESCRIPTION = "Success";
const PATH_PARAM = /:([^/]+)/g;
const WILDCARD_SEGMENT = /\/\*$/;
const WILDCARD_PARAM = "wildcard";
const UNTYPED_PATH_PARAM: JsonSchema = { type: "string" };

const toJsonSchema = (schema: ZodType): JsonSchema =>
  z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });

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
    const fieldType = unwrapOptional(field);
    const isOptional = fieldType !== field;
    return {
      name,
      in: "query",
      ...(isOptional ? {} : { required: true }),
      schema: toJsonSchema(fieldType),
    };
  });
};

const operationOf = (route: AnyRoute): Operation => {
  const parameters = [...pathParameters(route), ...queryParameters(route)];
  const body: ZodType | undefined = route.validation?.body;
  return {
    ...(parameters.length > 0 && { parameters }),
    ...(body && {
      requestBody: {
        required: true,
        content: { [JSON_MEDIA_TYPE]: { schema: toJsonSchema(body) } },
      },
    }),
    responses: {
      [getDefaultStatusFromMethod(route.method)]: { description: SUCCESS_DESCRIPTION },
    },
  };
};

const buildDocument = (info: OpenApiConfig["info"], routes: readonly AnyRoute[]) => {
  const paths: Record<string, Record<string, Operation>> = {};
  for (const route of routes) {
    const pathItem = (paths[toOpenApiPath(route.path)] ??= {});
    pathItem[route.method.toLowerCase()] = operationOf(route);
  }
  return { openapi: OPENAPI_VERSION, info, paths };
};

export const openapiFeature: FeatureDefinition = (config) => {
  const openapi = config.openapi;
  if (!openapi) return undefined;
  const path = openapi.path ?? DEFAULT_PATH;

  return {
    create: () => {
      const userRoutes: AnyRoute[] = [];
      return {
        routes: [{ method: "GET", path, handler: () => buildDocument(openapi.info, userRoutes) }],
        reservedPrefixes: [path],
        onRoute: (route) => userRoutes.push(route),
      };
    },
  };
};
