import { Glob } from "bun";
import { expect, it } from "bun:test";

const REPOSITORY_ROOT = `${import.meta.dir}/../..`;
const TICKET = /\bLYN-\d+\b/;

const readAll = async (pattern: string, cwd: string) => {
  const texts: { path: string; text: string }[] = [];
  for await (const path of new Glob(pattern).scan({ cwd })) {
    texts.push({ path, text: await Bun.file(`${cwd}/${path}`).text() });
  }
  return texts;
};

it("[USAGE/AC-5] every TODO(lyn) in the examples names a ticket covered by test/usage", async () => {
  const usageTests = (await readAll("**/*.ts", import.meta.dir)).map(({ text }) => text).join("\n");
  const sources = await readAll("examples/*/src/**/*.ts", REPOSITORY_ROOT);
  const todos = sources.flatMap(({ path, text }) =>
    text
      .split("\n")
      .filter((line) => line.includes("TODO(lyn)"))
      .map((line) => ({ path, ticket: TICKET.exec(line)?.[0] }))
  );

  const uncovered = todos.filter(({ ticket }) => !ticket || !usageTests.includes(`${ticket}:`));

  expect(todos.length).toBeGreaterThan(0);
  expect(uncovered).toEqual([]);
});
