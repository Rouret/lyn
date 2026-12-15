import { $ } from "bun";

const EXAMPLE_DIR = "examples/feedback-board";

try {
  await $`bun run pack:example`;
  await $`bun run typecheck`.cwd(EXAMPLE_DIR);
  await $`bun run test`.cwd(EXAMPLE_DIR);
} finally {
  // pack:example reinstalls a fresh tarball, which rewrites the example's package.json and lockfile.
  await $`git checkout -- ${EXAMPLE_DIR}`;
  await $`docker compose stop postgres-test`.cwd(EXAMPLE_DIR);
}
