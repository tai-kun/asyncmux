import { test, describe, beforeEach } from "vite-plus/test";

import { createAsyncContextStorage } from "../src/_async-context.js";
import Asyncmux from "../src/asyncmux.js";
import { ReentrantLockError } from "../src/errors.js";

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

let log: string[];

async function runTask(type: "R" | "W", id: string, delay: number): Promise<void> {
  log.push(`${type}-${id} start`);
  await sleep(delay);
  log.push(`${type}-${id} end`);
}

function max(a: number, b: number): number {
  return a > b ? a : b;
}

beforeEach(() => {
  log = [];
});

describe("lock", () => {
  test("異なるキーは互いに影響しない", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "K1", 200);
      })(),
      (async () => {
        using _ = await mux.lock("key2");
        await runTask("W", "K2", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual(["W-K1 start", "W-K2 start", "W-K2 end", "W-K1 end"]);
  });

  test("同じキーは直列実行される", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "K1", 200);
      })(),
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "K2", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual(["W-K1 start", "W-K1 end", "W-K2 start", "W-K2 end"]);
  });

  test("キーなしは直列実行される", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.lock();
        await runTask("W", "K1", 200);
      })(),
      (async () => {
        using _ = await mux.lock();
        await runTask("W", "K2", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual(["W-K1 start", "W-K1 end", "W-K2 start", "W-K2 end"]);
  });

  test("キーなしロックは全ロックに対して排他制御を行う", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.lock();
        await runTask("W", "K1", 300);
      })(),
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "K2", 200);
      })(),
      (async () => {
        using _ = await mux.lock("key2");
        await runTask("W", "K3", 0);
      })(),
      (async () => {
        using _ = await mux.lock();
        await runTask("W", "K4", 200);
      })(),
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "K5", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual([
      "W-K1 start",
      "W-K1 end",
      "W-K2 start",
      "W-K3 start",
      "W-K3 end",
      "W-K2 end",
      "W-K4 start",
      "W-K4 end",
      "W-K5 start",
      "W-K5 end",
    ]);
  });
});

describe("rLock", () => {
  test("複数の読み取り操作は並列実行される", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.rLock("key1");
        await runTask("R", "K1", 200);
      })(),
      (async () => {
        using _ = await mux.rLock("key1");
        await runTask("R", "K2", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual(["R-K1 start", "R-K2 start", "R-K2 end", "R-K1 end"]);
  });

  test("グローバル読み取りロックは書き込みロックと排他しつつ読み取りとは並行実行される", async ({
    expect,
  }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.rLock();
        await runTask("R", "G1", 100);
      })(),
      (async () => {
        using _ = await mux.rLock("key1");
        await runTask("R", "K1", 0);
      })(),
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "K1", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual([
      "R-G1 start",
      "R-K1 start",
      "R-K1 end",
      "R-G1 end",
      "W-K1 start",
      "W-K1 end",
    ]);
  });
});

describe("lock, rLock", () => {
  test("書き込みロック中に読み取りロックは待機する", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "1", 200);
      })(),
      (async () => {
        using _ = await mux.rLock("key1");
        await runTask("R", "1", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual(["W-1 start", "W-1 end", "R-1 start", "R-1 end"]);
  });

  test("読み取りロック中に書き込みロックは待機する", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();

    // 実行
    await Promise.all([
      (async () => {
        using _ = await mux.rLock("key1");
        await runTask("R", "1", 200);
      })(),
      (async () => {
        using _ = await mux.lock("key1");
        await runTask("W", "1", 0);
      })(),
    ]);

    // 検証
    expect(log).toStrictEqual(["R-1 start", "R-1 end", "W-1 start", "W-1 end"]);
  });
});

describe("AbortSignal による中断", () => {
  test("すでに中断されているシグナルを渡した場合、即座に拒否される", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();
    const ac = new AbortController();
    const abortError = new Error("Already aborted");
    ac.abort(abortError);

    // 実行
    const promise = mux.lock({ signal: ac.signal });

    // 検証
    await expect(promise).rejects.toThrow(abortError);
  });

  test("ロック待機中に中断された場合、エラーを投げる", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();
    const ac = new AbortController();
    const abortError = new Error("Abort");
    using _ = await mux.lock();

    // 実行
    const promise = mux.lock({ signal: ac.signal });
    ac.abort(abortError);

    // 検証
    await expect(promise).rejects.toThrow(abortError);
  });
});

describe("高競合時の順序保証と相互排他", () => {
  test("同一キーへの大量の書き込み要求は FIFO 順で実行される", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();
    const order: number[] = [];
    let active = 0;
    let maxActive = 0;

    // 実行
    await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        mux.lock("shared").then((lock) => {
          active++;
          maxActive = max(maxActive, active);
          order.push(i);
          active--;
          lock.release();
        }),
      ),
    );

    // 検証
    expect(order).toStrictEqual(Array.from({ length: 50 }, (_, i) => i));
    expect(maxActive).toBe(1);
  });

  test("混在負荷でも相互排他と共有読み取りが維持される", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();
    const violations: string[] = [];
    const readers = {
      a: 0,
      b: 0,
    };
    const writers = {
      a: 0,
      b: 0,
    };

    // 実行
    await Promise.all(
      Array.from({ length: 60 }, (_, i) => {
        const key = i % 2 === 0 ? "a" : "b";

        if (i % 3 === 2) {
          return mux.lock(key).then(async (lock) => {
            writers[key]++;
            if (readers[key] > 0 || writers[key] > 1) {
              violations.push(`W overlapped: ${i}`);
            }

            await sleep(1);
            writers[key]--;
            lock.release();
          });
        }

        return mux.rLock(key).then(async (lock) => {
          readers[key]++;
          if (writers[key] > 0) {
            violations.push(`R overlapped W: ${i}`);
          }

          await sleep(1);
          readers[key]--;
          lock.release();
        });
      }),
    );

    // 検証
    expect(violations).toStrictEqual([]);
  });
});

describe("エッジケースとデバッグログ出力", () => {
  test("デバッグログ有効時にロック取得・待機・中断・解放・再入が正常に動作する", async ({
    expect,
  }) => {
    // 準備
    const { resetSync, configureSync } = await import("@logtape/logtape");
    const records: unknown[] = [];
    configureSync({
      sinks: {
        memory: (record) => {
          records.push(record);
        },
      },
      loggers: [
        {
          sinks: ["memory"],
          category: ["asyncmux"],
          lowestLevel: "debug",
        },
      ],
    });

    try {
      if (createAsyncContextStorage() !== undefined) {
        const reentrantMux = new Asyncmux({ preventReentrancy: true });
        const heldForReentrant = await reentrantMux.lock("re");
        expect(() => reentrantMux.lock("re")).toThrow(ReentrantLockError);
        heldForReentrant.release();
      }

      const mux = new Asyncmux();
      const abortedController = new AbortController();
      abortedController.abort("already");

      // 実行
      await expect(mux.lock({ signal: abortedController.signal })).rejects.toBe("already");

      const globalWrite = await mux.lock();
      const cancelController = new AbortController();
      const cancelled = mux.rLock({
        key: "k1",
        signal: cancelController.signal,
      });
      const queuedWrite = mux.lock("k1");
      const queuedGlobalWrite = mux.lock();
      const queuedAfterGlobal = mux.rLock("k2");

      cancelController.abort("cancelled");
      await expect(cancelled).rejects.toBe("cancelled");

      globalWrite.release();
      const w1 = await queuedWrite;
      w1.release();
      const gw = await queuedGlobalWrite;
      gw.release();
      const r2 = await queuedAfterGlobal;
      r2.release();

      // 検証
      expect(records.length).toBeGreaterThan(0);
    } finally {
      resetSync();
    }
  });

  test("AbortSignal 付きで取得したロックは完了後に中断しても影響を受けない", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();
    const ac = new AbortController();

    // 実行
    const lock = await mux.lock({
      key: "safe",
      signal: ac.signal,
    });
    ac.abort("late");
    lock.release();

    // 検証
    expect(lock.released).toBe(true);
  });

  test("解放コールバック内で同期的に再評価が走ってもキューが正しく処理される", async ({
    expect,
  }) => {
    // 準備
    const mux = new Asyncmux();
    const order: string[] = [];
    const first = await mux.lock("k");

    // 実行
    const second = mux.lock("k").then((lock) => {
      order.push("second");
      lock.release();
    });
    const third = mux.lock("k").then((lock) => {
      order.push("third");
      lock.release();
    });
    first.release();
    await Promise.all([second, third]);

    // 検証
    expect(order).toStrictEqual(["second", "third"]);
  });
});
