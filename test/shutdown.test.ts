import { internalLogger } from "#lyn/logger";
import { forgetOnShutdownSignal, stopOnShutdownSignal } from "#lyn/shutdown";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";

const SIGNALS = ["SIGINT", "SIGTERM"] as const;

// stop() runs, then its failures are logged, a few ticks after the signal.
const settle = () => Bun.sleep(10);

// A listener of the test's own keeps the re-raised signal from killing the test process.
const keepProcessAlive = () => {};

describe("shutdown on signal", () => {
  afterEach(() => {
    for (const signal of SIGNALS) process.off(signal, keepProcessAlive);
  });

  it.each([...SIGNALS])("stops every registered app on %s, then detaches", async (signal) => {
    process.on(signal, keepProcessAlive);
    const before = process.listenerCount(signal);
    const first = { stop: mock(async () => {}) };
    const second = { stop: mock(async () => {}) };
    stopOnShutdownSignal(first);
    stopOnShutdownSignal(second);
    expect(process.listenerCount(signal)).toBe(before + 1);

    process.emit(signal, signal);
    await settle();

    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(second.stop).toHaveBeenCalledTimes(1);
    expect(process.listenerCount(signal)).toBe(before);
    forgetOnShutdownSignal(first);
    forgetOnShutdownSignal(second);
  });

  it("logs a failing stop() and keeps stopping the other apps", async () => {
    process.on("SIGTERM", keepProcessAlive);
    const logError = spyOn(internalLogger, "error").mockImplementation(() => {});
    const failing = { stop: mock(async () => Promise.reject(new Error("boom"))) };
    const healthy = { stop: mock(async () => {}) };
    stopOnShutdownSignal(failing);
    stopOnShutdownSignal(healthy);

    process.emit("SIGTERM", "SIGTERM");
    await settle();

    const logCalls = [...logError.mock.calls];
    logError.mockRestore();
    forgetOnShutdownSignal(failing);
    forgetOnShutdownSignal(healthy);

    expect(healthy.stop).toHaveBeenCalledTimes(1);
    expect(logCalls).toHaveLength(1);
    expect(logCalls[0]?.[1]).toBe("Failed to stop the server");
  });

  it("does not re-raise the signal when another listener handles it", async () => {
    process.on("SIGINT", keepProcessAlive);
    const kill = mock(() => true);
    const originalKill = process.kill;
    process.kill = kill as unknown as typeof process.kill;
    const app = { stop: mock(async () => {}) };
    stopOnShutdownSignal(app);

    try {
      process.emit("SIGINT", "SIGINT");
      await settle();
    } finally {
      process.kill = originalKill;
    }

    expect(app.stop).toHaveBeenCalledTimes(1);
    expect(kill).not.toHaveBeenCalled();
    forgetOnShutdownSignal(app);
  });

  it("re-raises the signal when nobody else listens to it", async () => {
    const kill = mock(() => true);
    const originalKill = process.kill;
    process.kill = kill as unknown as typeof process.kill;
    const app = { stop: mock(async () => {}) };
    stopOnShutdownSignal(app);

    try {
      process.emit("SIGTERM", "SIGTERM");
      await settle();
    } finally {
      process.kill = originalKill;
    }

    expect(kill).toHaveBeenCalledWith(process.pid, "SIGTERM");
    forgetOnShutdownSignal(app);
  });

  it("detaches the listeners when the last app is forgotten", () => {
    const before = process.listenerCount("SIGTERM");
    const app = { stop: async () => {} };
    stopOnShutdownSignal(app);
    forgetOnShutdownSignal(app);
    forgetOnShutdownSignal(app);

    expect(process.listenerCount("SIGTERM")).toBe(before);
  });
});
