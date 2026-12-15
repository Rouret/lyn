import { Glob } from "bun";
import { expect, it } from "bun:test";

const INTERNAL_SPECIFIER = /(?:from|import\()\s*["'](?:#lyn\/|(?:\.{1,2}\/)*src\/)/;

it("[USAGE/AC-1] usage scenarios import neither #lyn/* nor src/", async () => {
  const offenders: string[] = [];
  for await (const path of new Glob("**/*.ts").scan({ cwd: import.meta.dir, absolute: true })) {
    if (INTERNAL_SPECIFIER.test(await Bun.file(path).text())) offenders.push(path);
  }

  expect(offenders).toEqual([]);
});
