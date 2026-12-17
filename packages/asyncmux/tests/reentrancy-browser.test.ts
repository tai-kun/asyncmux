import { resetSync, configureSync } from "@logtape/logtape";
import { vi, test, afterAll, describe, beforeAll } from "vite-plus/test";

const mockAsyncContext = vi.hoisted(() => {
  class FakeAsyncLocalStorage<TStore> {
    #store: TStore | undefined;

    public getStore(): TStore | undefined {
      return this.#store;
    }

    public run<TResult>(store: TStore, callback: () => TResult): TResult {
      const previous = this.#store;
      this.#store = store;

      try {
        return callback();
      } finally {
        this.#store = previous;
      }
    }

    public enterWith(store: TStore): void {
      this.#store = store;
    }
  }

  return {
    createAsyncContextStorage: <TStore>() => new FakeAsyncLocalStorage<TStore>(),
  };
});

vi.mock("../src/_async-context.js", () => ({
  createAsyncContextStorage: mockAsyncContext.createAsyncContextStorage,
}));

import asyncmux from "../src/asyncmux-in-class.js";
import Asyncmux from "../src/asyncmux.js";
import { ReentrantLockError } from "../src/errors.js";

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

describe("Asyncmux の再入検出（擬似非同期コンテキスト）", () => {
  test("書き込みロック保持中は競合する要求を再入として拒否する", async ({ expect }) => {
    const mux = new Asyncmux({ preventReentrancy: true });
    const lock = await mux.lock("key");

    expect(() => mux.lock("key")).toThrow(ReentrantLockError);
    expect(() => mux.rLock("key")).toThrow(ReentrantLockError);
    expect(() => mux.lock()).toThrow(ReentrantLockError);
    expect(() => mux.rLock()).toThrow(ReentrantLockError);
    expect(messages.some((message) => message.includes("Reentrant"))).toBe(true);

    const otherLock = await mux.lock("other");
    otherLock.release();
    lock.release();
  });

  test("読み取りロック保持中は同じキーの書き込みのみ拒否し、読み取り同士は共有する", async ({
    expect,
  }) => {
    const mux = new Asyncmux({ preventReentrancy: true });
    const readLock = await mux.rLock("key");

    expect(() => mux.lock("key")).toThrow(ReentrantLockError);
    expect(() => mux.lock()).toThrow(ReentrantLockError);

    const secondReadLock = await mux.rLock("key");
    const globalReadLock = await mux.rLock();
    const otherReadLock = await mux.rLock("other");

    otherReadLock.release();
    globalReadLock.release();
    secondReadLock.release();
    readLock.release();
  });

  test("グローバル書き込みロック保持中はすべての要求を拒否する", async ({ expect }) => {
    const mux = new Asyncmux({ preventReentrancy: true });
    const lock = await mux.lock();

    expect(() => mux.lock()).toThrow(ReentrantLockError);
    expect(() => mux.rLock("key")).toThrow(ReentrantLockError);

    lock.release();
  });

  test("グローバル読み取りロック保持中は書き込みを拒否し、読み取りは共有する", async ({
    expect,
  }) => {
    const mux = new Asyncmux({ preventReentrancy: true });
    const readLock = await mux.rLock();

    expect(() => mux.lock()).toThrow(ReentrantLockError);
    expect(() => mux.lock("key")).toThrow(ReentrantLockError);

    const secondGlobalReadLock = await mux.rLock();
    const localReadLock = await mux.rLock("key");

    localReadLock.release();
    secondGlobalReadLock.release();
    readLock.release();
  });

  test("同じ同期実行内の複数要求は再入とみなさず、保持状態を管理する", async ({ expect }) => {
    const mux = new Asyncmux({ preventReentrancy: true });

    const firstPromise = mux.lock("a");
    const secondPromise = mux.lock("b");
    const thirdPromise = mux.lock("b");
    const first = await firstPromise;
    const second = await secondPromise;

    second.release();
    const third = await thirdPromise;
    expect(third.released).toBe(false);
    third.release();
    first.release();
  });

  test("中断シグナル付きで取得したロックを解放できる", async ({ expect }) => {
    const mux = new Asyncmux({ preventReentrancy: true });
    const controller = new AbortController();
    const lock = await mux.lock({
      key: "signal",
      signal: controller.signal,
    });

    expect(lock.released).toBe(false);
    lock.release();
    expect(lock.released).toBe(true);
  });
});

describe("Asyncmux の再入検出（擬似非同期コンテキスト）", () => {
  test("AsyncContextTracker で同じオブジェクトへの再入を拒否する", async ({ expect }) => {
    class ReentrantService {
      @asyncmux
      async outer(): Promise<number> {
        return this.inner();
      }

      @asyncmux
      async inner(): Promise<number> {
        return 1;
      }
    }

    await expect(new ReentrantService().outer()).rejects.toThrow(ReentrantLockError);
    expect(messages.some((message) => message.includes("Reentrant"))).toBe(true);
  });

  test("AsyncContextTracker で書き込み中の読み取り再入と読み取り中の書き込み再入を拒否する", async ({
    expect,
  }) => {
    class MixedService {
      @asyncmux
      async writeThenRead(): Promise<string> {
        return this.readInner();
      }

      @asyncmux.readonly
      async readThenWrite(): Promise<string> {
        return this.writeInner();
      }

      @asyncmux.readonly
      async readThenRead(): Promise<string> {
        return this.readInner();
      }

      @asyncmux.readonly
      async readInner(): Promise<string> {
        return "read";
      }

      @asyncmux
      async writeInner(): Promise<string> {
        return "write";
      }
    }

    const service = new MixedService();

    await expect(service.writeThenRead()).rejects.toThrow(ReentrantLockError);
    await expect(service.readThenWrite()).rejects.toThrow(ReentrantLockError);
    await expect(service.readThenRead()).resolves.toBe("read");
  });

  test("AsyncContextTracker で別オブジェクトへのネストしたロックは許可される", async ({
    expect,
  }) => {
    class NestedService {
      @asyncmux
      async call(other: OtherService): Promise<string> {
        return other.inner();
      }
    }

    class OtherService {
      @asyncmux
      async inner(): Promise<string> {
        return "other";
      }
    }

    await expect(new NestedService().call(new OtherService())).resolves.toBe("other");
  });
});
