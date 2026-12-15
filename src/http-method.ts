const LYN_SUPPORTED_METHODS = {
  GET: true,
  DELETE: true,
  POST: true,
  PUT: true,
  PATCH: true,
} as const;

export type LynSupportedMethods = keyof typeof LYN_SUPPORTED_METHODS;

/** Methods Lyn answers without a builder: HEAD on user GET routes, OPTIONS on every path. */
export const IMPLICIT_METHOD = { HEAD: "HEAD", OPTIONS: "OPTIONS" } as const;

export type RouterMethod = LynSupportedMethods | typeof IMPLICIT_METHOD.HEAD;

const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", IMPLICIT_METHOD.HEAD, IMPLICIT_METHOD.OPTIONS]);

/** Every supported method that can change state, so a new one is CSRF-checked by default. */
export const UNSAFE_METHODS: ReadonlySet<string> = new Set(
  Object.keys(LYN_SUPPORTED_METHODS).filter((method) => !SAFE_METHODS.has(method))
);

export const formatAllowHeader = (allowedMethods: readonly RouterMethod[]): string =>
  [...allowedMethods, IMPLICIT_METHOD.OPTIONS].join(", ");
