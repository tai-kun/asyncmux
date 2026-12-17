import { resetSync, configureSync } from "@logtape/logtape";
import { test, afterAll, describe, beforeAll } from "vite-plus/test";

import { isLogDebugEnabled } from "../src/_logger.js";
import asyncmux from "../src/asyncmux-in-class.js";
import Asyncmux from "../src/asyncmux.js";
import { ReentrantLockError } from "../src/errors.js";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const supportsAsyncContext = (() => {
  try {
    const proc = (globalThis as { process?: { getBuiltinModule?(id: string): object | undefined } })
      .process;

    return Boolean(proc?.getBuiltinModule?.("node:async_hooks"));
  } catch {
    return false;
  }
})();

const messages: string[] = [];

beforeAll(() => {
  configureSync({
    sinks: {
      test: (record) => {
        messages.push(record.message.map(String).join(""));
      },
    },
    loggers: [
      {
        sinks: ["test"],
        category: "asyncmux",
        lowestLevel: "trace",
      },
    ],
  });
});

afterAll(() => {
  resetSync();
});

describe("デバッグログ有効時の動作", () => {
  test("関数形式のロックで待機・中断・解放のログ出力経路を通る", async ({ expect }) => {
    expect(isLogDebugEnabled()).toBe(true);
    messages.length = 0;
    const target = {};

    const writeLock = await asyncmux(target);
    const readLockPromise = asyncmux.readonly(target);
    writeLock.release();
    const readLock = await readLockPromise;
    readLock.release();

    const sharedReadLock = await asyncmux.readonly(target);
    const writeLockPromise = asyncmux(target);
    sharedReadLock.release();
    const nextWriteLock = await writeLockPromise;
    nextWriteLock.release();

    const preAborted = new AbortController();
    preAborted.abort("既に中断済み");
    await expect(asyncmux(target, preAborted.signal)).rejects.toBe("既に中断済み");
    expect(messages.length).toBeGreaterThan(0);

    const holder = await asyncmux(target);
    const waitingAbort = new AbortController();
    const cancelled = asyncmux(target, waitingAbort.signal);
    waitingAbort.abort("待機中に中断");
    await expect(cancelled).rejects.toBe("待機中に中断");
    holder.release();
  });

  test("待機中のリクエストを中断シグナル付きで取得できる", async ({ expect }) => {
    const target = {};
    const writer = await asyncmux(target);
    const writerController = new AbortController();
    const waitingWriter = asyncmux(target, writerController.signal);
    const waitingReader = asyncmux.readonly(target, new AbortController().signal);
    writer.release();
    const nextWriter = await waitingWriter;
    expect(nextWriter.released).toBe(false);
    nextWriter.release();
    const nextReader = await waitingReader;
    expect(nextReader.released).toBe(false);
    nextReader.release();
  });

  test("クラスメソッドデコレーターの待機・解放経路を通る", async ({ expect }) => {
    class Service {
      @asyncmux
      async write(ms: number): Promise<number> {
        await sleep(ms);
        return ms;
      }

      @asyncmux.readonly
      async read(ms: number): Promise<number> {
        await sleep(ms);
        return ms;
      }
    }

    const service = new Service();

    await expect(Promise.all([service.write(10), service.read(1)])).resolves.toStrictEqual([10, 1]);
    await expect(
      Promise.all([service.read(10), service.write(1), service.write(1)]),
    ).resolves.toStrictEqual([10, 1, 1]);
  });

  test("Asyncmux の待機・中断・再入検出のログ出力経路を通る", async ({ expect }) => {
    const mux = new Asyncmux();
    const globalLock = await mux.lock();
    const readPromise = mux.rLock("key");
    globalLock.release();
    const readLock = await readPromise;
    const writePromise = mux.lock("key");
    readLock.release();
    const writeLock = await writePromise;
    writeLock.release();

    const preAborted = new AbortController();
    preAborted.abort("即時中断");
    await expect(mux.lock({ signal: preAborted.signal })).rejects.toBe("即時中断");

    const holder = await mux.lock();
    const waitingAbort = new AbortController();
    const cancelled = mux.lock({
      key: "key",
      signal: waitingAbort.signal,
    });
    waitingAbort.abort("待機中断");
    await expect(cancelled).rejects.toBe("待機中断");
    holder.release();

    const reentrantMux = new Asyncmux({ preventReentrancy: true });
    const firstLock = await reentrantMux.lock("same");
    if (supportsAsyncContext) {
      expect(() => reentrantMux.lock("same")).toThrow(ReentrantLockError);
    }
    firstLock.release();
  });
});
