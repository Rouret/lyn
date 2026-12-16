import { Glob } from "bun";
import { expect, it } from "bun:test";

const REPOSITORY_ROOT = `${import.meta.dir}/../..`;
const GAP = /TODO\(lyn\) ([a-z0-9-]+):/;

const readAll = async (pattern: string, cwd: string) => {
  const texts: { path: string; text: string }[] = [];
  for await (const path of new Glob(pattern).scan({ cwd })) {
    texts.push({ path, text: await Bun.file(`${cwd}/${path}`).text() });
  }
  return texts;
};

it("[USAGE/AC-5] every TODO(lyn) in the examples names a gap covered by test/usage", async () => {
  const usageTests = (await readAll("**/*.ts", import.meta.dir)).map(({ text }) => text).join("\n");
  const sources = await readAll("examples/*/src/**/*.ts", REPOSITORY_ROOT);
  const todos = sources.flatMap(({ path, text }) =>
    text
      .split("\n")
      .filter((line) => line.includes("TODO(lyn)"))
      .map((line) => ({ path, gap: GAP.exec(line)?.[1] }))
  );

  expect(sources.length).toBeGreaterThan(0);

  const uncovered = todos.filter(({ gap }) => !gap || !usageTests.includes(`${gap}:`));

  expect(uncovered).toEqual([]);
});
