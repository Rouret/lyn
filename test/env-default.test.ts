import { Lyn, LynEnvError } from "#lyn/index";
import { describe, expect, it } from "bun:test";
import { TEST_LYN_CONFIG } from "test/constantsTest";

const PORT_NAME = "LYN_TEST_DEFAULT_PORT";

const withPort = <T>(value: string | undefined, run: () => T): T => {
  const previous = Bun.env[PORT_NAME];
  if (value === undefined) delete Bun.env[PORT_NAME];
  else Bun.env[PORT_NAME] = value;
  try {
    return run();
  } finally {
    if (previous === undefined) delete Bun.env[PORT_NAME];
    else Bun.env[PORT_NAME] = previous;
  }
};

const createApp = () =>
  new Lyn({
    ...TEST_LYN_CONFIG,
    env: { port: { name: PORT_NAME, type: "number", default: 3000 } },
  });

describe("[ENV] default values", () => {
  it("[ENV/AC-1] uses the default when the variable is unset", () => {
    expect(withPort(undefined, () => createApp().env.port)).toBe(3000);
  });

  it("[ENV/AC-1] uses the default when the variable is blank", () => {
    expect(withPort("  ", () => createApp().env.port)).toBe(3000);
  });

  it("[ENV/AC-2] prefers the environment value over the default", () => {
    expect(withPort("8080", () => createApp().env.port)).toBe(8080);
  });

  it("[ENV/AC-3] still refuses an invalid value when a default exists", () => {
    withPort("abc", () => {
      expect(createApp).toThrow(LynEnvError);
      expect(createApp).toThrow(`${PORT_NAME}: expected a number`);
    });
  });

  it("[ENV/AC-4] types a variable with a default without undefined", () => {
    const app = withPort(undefined, () =>
      new Lyn({
        ...TEST_LYN_CONFIG,
        env: {
          port: { name: PORT_NAME, type: "number", default: 3000 },
          debug: { name: "LYN_TEST_DEFAULT_DEBUG", type: "boolean", default: false },
          host: { name: "LYN_TEST_DEFAULT_HOST", type: "string", optional: true, default: "localhost" },
          site: { name: "LYN_TEST_DEFAULT_SITE", type: "url", default: "https://example.com" },
        },
      })
    );

    const port: number = app.env.port;
    const debug: boolean = app.env.debug;
    const host: string = app.env.host;
    const site: string = app.env.site;

    expect({ port, debug, host, site }).toEqual({
      port: 3000,
      debug: false,
      host: "localhost",
      site: "https://example.com",
    });
  });

  it("[ENV/AC-4] refuses a default that does not match the type", () => {
    const build = () =>
      new Lyn({
        ...TEST_LYN_CONFIG,
        env: {
          // @ts-expect-error a number variable needs a number default
          port: { name: PORT_NAME, type: "number", default: "3000" },
          // @ts-expect-error a boolean variable needs a boolean default
          debug: { name: "LYN_TEST_DEFAULT_DEBUG", type: "boolean", default: 1 },
          // @ts-expect-error a string variable needs a string default
          host: { name: "LYN_TEST_DEFAULT_HOST", type: "string", default: 80 },
        },
      });

    expect(typeof build).toBe("function");
  });
});

const EXAMPLE_SOURCES = `${import.meta.dir}/../examples/feedback-board/src`;

it("[ENV/AC-5] the example takes PORT from its env config with a default", async () => {
  const app = await Bun.file(`${EXAMPLE_SOURCES}/app.ts`).text();
  const index = await Bun.file(`${EXAMPLE_SOURCES}/index.ts`).text();

  expect(app).toMatch(/name: "PORT", type: "number", default: 3000/);
  expect(index).toContain("app.env.port");
  expect(index).not.toContain("Bun.env.PORT");
  expect(index).not.toContain("TODO(lyn)");
});
