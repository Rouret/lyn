const DEVELOPMENT_NODE_ENVS = new Set(["development", "test", "lyn-test"]);

export function isStrictNodeEnv(nodeEnv: string): boolean {
  return !DEVELOPMENT_NODE_ENVS.has(nodeEnv);
}
