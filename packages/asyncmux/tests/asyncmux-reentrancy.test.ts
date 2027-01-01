import { test, describe } from "vite-plus/test";

import { createAsyncContextStorage } from "../src/_async-context.js";
import Asyncmux from "../src/asyncmux.js";
import { ReentrantLockError } from "../src/errors.js";

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const supportsAsyncContext = createAsyncContextStorage() !== null;

describe("再入の検出", () => {
  test.skipIf(!supportsAsyncContext)(
    "保持中の書き込みロックと同じキーの書き込みロックを要求するとエラーになる",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _ = await mux.lock("key");

      // 検証
      expect(() => mux.lock("key")).toThrow(ReentrantLockError);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "保持中の書き込みロックと同じキーの読み取りロックを要求するとエラーになる",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _ = await mux.lock("key");

      // 検証
      expect(() => mux.rLock("key")).toThrow(ReentrantLockError);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "保持中の読み取りロックと同じキーの書き込みロックを要求するとエラーになる",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _ = await mux.rLock("key");

      // 検証
      expect(() => mux.lock("key")).toThrow(ReentrantLockError);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "保持中の読み取りロックと同じキーの読み取りロックは許可される",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _1 = await mux.rLock("key");
      using _2 = await mux.rLock("key");

      // 検証
      expect(_2.released).toBe(false);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "保持中のロックと異なるキーのロックは許可される",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _1 = await mux.lock("key1");
      using _2 = await mux.lock("key2");

      // 検証
      expect(_2.released).toBe(false);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "グローバル書き込みロックの保持中はキー付きロックを要求できない",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _ = await mux.lock();

      // 検証
      expect(() => mux.lock("key")).toThrow(ReentrantLockError);
      expect(() => mux.rLock("key")).toThrow(ReentrantLockError);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "キー付きロックの保持中はグローバル書き込みロックを要求できない",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _ = await mux.lock("key");

      // 検証
      expect(() => mux.lock()).toThrow(ReentrantLockError);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "グローバル読み取りロックの保持中は書き込みロックを要求できない",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _ = await mux.rLock();

      // 検証
      expect(() => mux.lock("key")).toThrow(ReentrantLockError);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "保持中のロックを解放した後は同じキーのロックを再取得できる",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      {
        using _ = await mux.lock("key");
      }
      using _ = await mux.lock("key");

      // 検証
      expect(_.released).toBe(false);
    },
  );

  test.skipIf(!supportsAsyncContext)("await をまたいだ再入も検出される", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux({ preventReentrancy: true });

    // 実行
    using _ = await mux.lock("key");
    await sleep(20);

    // 検証
    expect(() => mux.lock("key")).toThrow(ReentrantLockError);
  });

  test.skipIf(!supportsAsyncContext)(
    "複数のキーを保持した状態での再入も検出される",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _1 = await mux.lock("key1");
      using _2 = await mux.lock("key2");

      // 検証
      expect(() => mux.lock("key1")).toThrow(ReentrantLockError);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "異なるインスタンス間では再入にならない",
    async ({ expect }) => {
      // 準備
      const muxA = new Asyncmux({ preventReentrancy: true });
      const muxB = new Asyncmux({ preventReentrancy: true });

      // 実行
      using _1 = await muxA.lock("key");
      using _2 = await muxB.lock("key");

      // 検証
      expect(_2.released).toBe(false);
    },
  );

  test.skipIf(!supportsAsyncContext)(
    "別タスクからのロック要求はエラーにならず待機する",
    async ({ expect }) => {
      // 準備
      const mux = new Asyncmux({ preventReentrancy: true });
      const order: string[] = [];

      // 実行
      await Promise.all([
        (async () => {
          using _ = await mux.lock("key");
          await sleep(50);
          order.push("A");
        })(),
        (async () => {
          using _ = await mux.lock("key");
          order.push("B");
        })(),
      ]);

      // 検証
      expect(order).toStrictEqual(["A", "B"]);
    },
  );

  test("再入検出が無効な場合は、同じキーの要求を待機させる", async ({ expect }) => {
    // 準備
    const mux = new Asyncmux();
    const controller = new AbortController();

    // 実行
    using _ = await mux.lock("key");
    const pending = mux.lock({
      key: "key",
      signal: controller.signal,
    });
    controller.abort("中断されました");

    // 検証
    await expect(pending).rejects.toBe("中断されました");
  });

  test("読み取りロック同士のネスト（グローバル⇔ローカル・同一キー）と別キー書き込みは再入エラーにせず、読み書き競合のみ検出する", async ({
    expect,
  }) => {
    if (!createAsyncContextStorage()) {
      return;
    }

    const mux = new Asyncmux({ preventReentrancy: true });

    // グローバル読み取り保持中 -> グローバル読み取り / ローカル読み取りは許可
    const gr = await mux.rLock();
    const grNested = await mux.rLock();
    const lrNested = await mux.rLock("a");
    // グローバル読み取り保持中 -> ローカル書き込みは再入エラー
    expect(() => mux.lock("a")).toThrow(ReentrantLockError);
    lrNested.release();
    grNested.release();
    gr.release();

    // ローカル読み取り保持中 -> グローバル読み取り / 同一ローカル読み取りは許可
    const lr = await mux.rLock("a");
    const grFromLr = await mux.rLock();
    grFromLr.release();
    const lrSame = await mux.rLock("a");
    // ローカル読み取り保持中 -> 別キー書き込みは許可
    const lwOther = await mux.lock("b");
    lwOther.release();
    lrSame.release();
    lr.release();

    // ローカル書き込み保持中 -> グローバル読み取りは再入エラー
    const lw = await mux.lock("a");
    expect(() => mux.rLock()).toThrow(ReentrantLockError);
    lw.release();
  });

  test("待機キュー経由で取得したロック内からの競合再入も検出し、連続マイクロタスク後の同一ティック並列取得も維持する", async ({
    expect,
  }) => {
    if (!createAsyncContextStorage()) {
      return;
    }

    const mux = new Asyncmux({ preventReentrancy: true });

    // 同一ティック並列要求 -> 順次解放 -> マイクロタスク経過後 -> 次の同一ティック並列要求も成功する
    const x1Promise = mux.lock("x");
    const x2Promise = mux.lock("x");
    const x1 = await x1Promise;
    x1.release();
    const x2 = await x2Promise;
    x2.release();

    await Promise.resolve();

    // 待機経由で取得した2番目ロックからの再入を検出
    const holderPromise = mux.lock("y");
    let reentrantError: unknown;
    const queuedTask = (async () => {
      const second = await mux.lock("y");
      try {
        await mux.lock("y");
      } catch (error) {
        reentrantError = error;
      } finally {
        second.release();
      }
    })();
    const holder = await holderPromise;
    await sleep(10);
    holder.release();
    await queuedTask;
    expect(reentrantError).toBeInstanceOf(ReentrantLockError);

    // 次の同一ティック並列取得（store.closing = false の復元確認）
    const p1 = mux.lock("z");
    const p2 = mux.lock("z");
    const z1 = await p1;
    z1.release();
    const z2 = await p2;
    z2.release();
  });
});
