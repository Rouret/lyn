import { $ } from "bun";

const EXAMPLE_DIR = "examples/feedback-board";
// The only tracked files pack:example rewrites when it reinstalls the tarball.
const FILES_REWRITTEN_BY_PACK = [`${EXAMPLE_DIR}/package.json`, `${EXAMPLE_DIR}/bun.lock`];

const uncommitted = (await $`git status --porcelain -- ${FILES_REWRITTEN_BY_PACK}`.text()).trim();
if (uncommitted) {
  throw new Error(
    `check:example restores ${FILES_REWRITTEN_BY_PACK.join(" and ")} when it ends, which would discard your uncommitted changes. Commit or stash them first:\n${uncommitted}`,
  );
}

async function runChecks() {
  await $`bun run pack:example`;
  await $`bun run typecheck`.cwd(EXAMPLE_DIR);
  await $`bun run test`.cwd(EXAMPLE_DIR);
}

const [checks] = await Promise.allSettled([runChecks()]);
const cleanups = await Promise.allSettled([
  $`git checkout -- ${FILES_REWRITTEN_BY_PACK}`,
  $`docker compose stop postgres-test`.cwd(EXAMPLE_DIR),
]);

const failures = [checks, ...cleanups].flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
if (failures.length === 1) throw failures[0];
if (failures.length > 1) throw new AggregateError(failures, "check:example and its cleanup failed");
