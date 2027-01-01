import { vi, test, describe, beforeEach } from "vite-plus/test";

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
      if (createAsyncContextStorage() !== null) {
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

  test("rLock(key) の文字列引数指定は別キーの書き込みロックと競合しない", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();
    const rLockA = await mux.rLock("a");

    // 実行
    const wLockB = await mux.lock("b");

    // 検証
    expect(wLockB.released).toBe(false);
    wLockB.release();
    rLockA.release();
  });

  test("グローバル書き込みロックはグローバル読み取り・ローカル読み取りと競合し、グローバル読み取りはグローバル書き込み・ローカル書き込みと競合する", async ({
    expect,
  }) => {
    // 1. グローバル読み取り保持中はグローバル書き込みが待機する
    const mux1 = new Asyncmux();
    const gr1 = await mux1.rLock();
    let gw1Acquired = false;
    const gw1Promise = mux1.lock().then((lock) => {
      gw1Acquired = true;
      return lock;
    });
    await sleep(10);
    expect(gw1Acquired).toBe(false);
    gr1.release();
    const gw1 = await gw1Promise;
    expect(gw1Acquired).toBe(true);
    gw1.release();

    // 2. ローカル読み取り保持中はグローバル書き込みが待機する
    const mux2 = new Asyncmux();
    const lr2 = await mux2.rLock("k");
    let gw2Acquired = false;
    const gw2Promise = mux2.lock().then((lock) => {
      gw2Acquired = true;
      return lock;
    });
    await sleep(10);
    expect(gw2Acquired).toBe(false);
    lr2.release();
    const gw2 = await gw2Promise;
    expect(gw2Acquired).toBe(true);
    gw2.release();

    // 3. グローバル書き込み保持中はグローバル読み取りが待機する
    const mux3 = new Asyncmux();
    const gw3 = await mux3.lock();
    let gr3Acquired = false;
    const gr3Promise = mux3.rLock().then((lock) => {
      gr3Acquired = true;
      return lock;
    });
    await sleep(10);
    expect(gr3Acquired).toBe(false);
    gw3.release();
    const gr3 = await gr3Promise;
    expect(gr3Acquired).toBe(true);
    gr3.release();

    // 4. ローカル書き込み保持中はグローバル読み取りが待機する
    const mux4 = new Asyncmux();
    const lw4 = await mux4.lock("k");
    let gr4Acquired = false;
    const gr4Promise = mux4.rLock().then((lock) => {
      gr4Acquired = true;
      return lock;
    });
    await sleep(10);
    expect(gr4Acquired).toBe(false);
    lw4.release();
    const gr4 = await gr4Promise;
    expect(gr4Acquired).toBe(true);
    gr4.release();
  });

  test("待機中のグローバル書き込みを中断すると後続の別キー読み取りが即座に取得され、取得済みロックの abort リスナーは解除される", async ({
    expect,
  }) => {
    // 準備
    const mux = new Asyncmux();
    const holder = await mux.lock("a");
    const gwCtrl = new AbortController();
    const rCtrl = new AbortController();
    using gwAddSpy = vi.spyOn(gwCtrl.signal, "addEventListener");
    using rAddSpy = vi.spyOn(rCtrl.signal, "addEventListener");
    using rRemoveSpy = vi.spyOn(rCtrl.signal, "removeEventListener");

    // 実行: グローバル書き込みを先頭に待機させ、後続に別キー読み取りを積む
    const gwPending = mux.lock({ signal: gwCtrl.signal });
    let rAcquired = false;
    const rPending = mux
      .rLock({
        key: "b",
        signal: rCtrl.signal,
      })
      .then((lock) => {
        rAcquired = true;
        return lock;
      });
    await sleep(10);
    expect(rAcquired).toBe(false);

    // グローバル書き込みを中断すると後続の rLock("b") が即時取得される
    gwCtrl.abort("cancel-gw");
    await expect(gwPending).rejects.toBe("cancel-gw");
    const rLock = await rPending;

    // 検証
    expect(rAcquired).toBe(true);
    expect(gwAddSpy).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
    expect(rAddSpy).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
    const rListener = rAddSpy.mock.calls[0]?.[1];
    expect(rRemoveSpy).toHaveBeenCalledWith("abort", rListener);

    rLock.release();
    holder.release();
  });

  test("ローカル書き込み待機中の別キー読み取りは追い越せるが、グローバル書き込み待機中の後続は追い越せない", async ({
    expect,
  }) => {
    // 1. ローカル書き込みがブロックされていても別キーの読み取りは取得できる
    const mux1 = new Asyncmux();
    const rA = await mux1.rLock("a");
    const rC = await mux1.rLock("c");
    const wA = mux1.lock("a");
    let rBAcquired = false;
    const rBPromise = mux1.rLock("b").then((lock) => {
      rBAcquired = true;
      return lock;
    });
    rC.release();
    const rB = await rBPromise;
    expect(rBAcquired).toBe(true);
    rB.release();
    rA.release();
    (await wA).release();

    // 2. グローバル書き込みが先頭待機している場合、別キーの解放でも後続は追い越せない
    const mux2 = new Asyncmux();
    const r2A = await mux2.rLock("a");
    const r2C = await mux2.rLock("c");
    const gw = mux2.lock();
    let r2BAcquired = false;
    const r2BPromise = mux2.rLock("b").then((lock) => {
      r2BAcquired = true;
      return lock;
    });
    r2C.release();
    await sleep(10);
    expect(r2BAcquired).toBe(false);
    r2A.release();
    (await gw).release();
    const r2B = await r2BPromise;
    expect(r2BAcquired).toBe(true);
    r2B.release();
  });
});
