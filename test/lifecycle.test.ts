import { sql } from "#lyn/db";
import type { Feature } from "#lyn/features/feature";
import { Lyn } from "#lyn/index";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TEST_LYN_CONFIG } from "test/constantsTest";
import * as schema from "test/fixtures/schema";

const TEST_DATABASE_URL = Bun.env.TEST_DATABASE_URL;
const SIGNALS = ["SIGINT", "SIGTERM"] as const;

type NamedFeature = Feature & { name: string };

const withFeatures = (features: NamedFeature[]) => {
  const app = new Lyn(TEST_LYN_CONFIG);
  (app as unknown as { features: NamedFeature[] }).features = features;
  return app;
};

const recordingFeature = (name: string, calls: string[], { failStart = false, failStop = false } = {}) => ({
  name,
  onStart: async () => {
    calls.push(`start ${name}`);
    if (failStart) throw new Error(`${name} cannot start`);
  },
  onStop: async () => {
    calls.push(`stop ${name}`);
    if (failStop) throw new Error(`${name} cannot stop`);
  },
});

describe("[LIFECYCLE] a failed listen()", () => {
  it("[LIFECYCLE/AC-2] stops the features already started, in reverse order", async () => {
    const calls: string[] = [];
    const app = withFeatures([
      recordingFeature("first", calls),
      recordingFeature("second", calls),
      recordingFeature("broken", calls, { failStart: true }),
      recordingFeature("never", calls),
    ]);

    await expect(app.listen()).rejects.toThrow("broken cannot start");

    expect(calls).toEqual(["start first", "start second", "start broken", "stop second", "stop first"]);
  });

  it("[LIFECYCLE/AC-3] rejects with the onStart error even when an onStop fails", async () => {
    const calls: string[] = [];
    const app = withFeatures([
      recordingFeature("first", calls),
      recordingFeature("second", calls, { failStop: true }),
      recordingFeature("broken", calls, { failStart: true }),
    ]);

    await expect(app.listen()).rejects.toThrow("broken cannot start");

    expect(calls).toEqual(["start first", "start second", "start broken", "stop second", "stop first"]);
  });

  it("[LIFECYCLE/AC-4] starts no server and leaves no shutdown listener", async () => {
    const listenersBefore = SIGNALS.map((signal) => process.listenerCount(signal));
    const app = withFeatures([recordingFeature("broken", [], { failStart: true })]);

    await expect(app.listen()).rejects.toThrow("broken cannot start");

    expect(() => app.url).toThrow("Server is not running");
    expect(SIGNALS.map((signal) => process.listenerCount(signal))).toEqual(listenersBefore);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("[LIFECYCLE] a failed migrateOnStart (Postgres)", () => {
  const originalCwd = process.cwd();
  let project: string;

  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), "lyn-lifecycle-"));
    process.chdir(project);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await rm(project, { recursive: true, force: true });
  });

  it("[LIFECYCLE/AC-1] closes the database pool when the migrations fail", async () => {
    await Bun.write(join(project, "drizzle/meta/_journal.json"), JSON.stringify({
      version: "7",
      dialect: "postgresql",
      entries: [{ idx: 0, version: "7", when: 1, tag: "0000_broken", breakpoints: true }],
    }));
    await Bun.write(join(project, "drizzle/0000_broken.sql"), "THIS IS NOT SQL;");
    const app = new Lyn({ ...TEST_LYN_CONFIG, database: { schema, url: TEST_DATABASE_URL!, migrateOnStart: true } });

    await expect(app.listen()).rejects.toThrow("migrateOnStart failed");

    const query = (async () => app.db.execute(sql`select 1`))();
    await expect(query).rejects.toThrow();
  });
});
