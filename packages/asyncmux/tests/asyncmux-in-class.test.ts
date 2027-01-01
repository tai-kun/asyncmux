import { vi, test, describe } from "vite-plus/test";

import { createAsyncContextStorage } from "../src/_async-context.js";
import asyncmux from "../src/asyncmux-in-class.js";
import { ReentrantLockError, DecoratorSupportError } from "../src/errors.js";

const dummyAsyncMethod = async (): Promise<string> => "ok";

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const invalidMethod = async (): Promise<void> => {};

const supportsAsyncContext = createAsyncContextStorage() !== null;

describe("基本的なロック取得と解放", () => {
  test("単一の書き込みロックを要求したとき、取得に成功する", async ({ expect }) => {
    // 準備
    const target = {};

    // 実行
    const lock = await asyncmux(target);

    // 検証
    expect(lock.released).toBe(false);
    expect(lock.release).toBeTypeOf("function");

    lock.release();
  });

  test("単一の読み取りロックを要求したとき、取得に成功する", async ({ expect }) => {
    // 準備
    const target = {};

    // 実行
    const lock = await asyncmux.readonly(target);

    // 検証
    expect(lock.released).toBe(false);

    lock.release();
  });
});

describe("並行実行制御", () => {
  test("書き込みロック中に読み取り要求をしたとき、解放されるまで待機する", async ({ expect }) => {
    // 準備
    const target = {};
    const writeLock = await asyncmux(target);
    let isReadResolved = false;

    // 実行
    const readLockPromise = asyncmux.readonly(target).then((lock) => {
      isReadResolved = true;

      return lock;
    });
    await sleep(50);
    const resolvedBeforeRelease = isReadResolved;
    writeLock.release();
    const readLock = await readLockPromise;

    // 検証
    expect(resolvedBeforeRelease).toBe(false);
    expect(isReadResolved).toBe(true);
    readLock.release();
  });

  test("読み取りロック中に別の読み取り要求をしたとき、即座に共有して取得できる", async ({
    expect,
  }) => {
    // 準備
    const target = {};
    const readLock1 = await asyncmux.readonly(target);

    // 実行
    const readLock2 = await asyncmux.readonly(target);

    // 検証
    expect(readLock2.released).toBe(false);

    readLock1.release();
    readLock2.release();
  });

  test("読み取りロック中に書き込み要求をしたとき、すべての読み取りが解放されるまで待機する", async ({
    expect,
  }) => {
    // 準備
    const target = {};
    const readLock = await asyncmux.readonly(target);
    let isWriteResolved = false;

    // 実行
    const writeLockPromise = asyncmux(target).then((lock) => {
      isWriteResolved = true;

      return lock;
    });
    await sleep(50);
    const resolvedBeforeRelease = isWriteResolved;
    readLock.release();
    const writeLock = await writeLockPromise;

    // 検証
    expect(resolvedBeforeRelease).toBe(false);
    expect(isWriteResolved).toBe(true);
    writeLock.release();
  });

  test("複数のリクエストがあるとき、先着順（FIFO）で実行される", async ({ expect }) => {
    // 準備
    const target = {};
    const executionOrder: string[] = [];
    const initialLock = await asyncmux(target);

    // 実行
    const readRequest = asyncmux.readonly(target).then((lock) => {
      executionOrder.push("R1");
      lock.release();
    });
    const writeRequest = asyncmux(target).then((lock) => {
      executionOrder.push("W2");
      lock.release();
    });
    initialLock.release();
    await Promise.all([readRequest, writeRequest]);

    // 検証
    expect(executionOrder).toStrictEqual(["R1", "W2"]);
  });
});

describe("中断処理", () => {
  test("すでに中断されているシグナルを渡したとき、即座に拒否される", async ({ expect }) => {
    // 準備
    const target = {};
    const controller = new AbortController();
    controller.abort("Already aborted");

    // 実行
    const promise = asyncmux(target, controller.signal);

    // 検証
    await expect(promise).rejects.toBe("Already aborted");
  });

  test("待機中に中断されたとき、キューから削除され拒否される", async ({ expect }) => {
    // 準備
    const target = {};
    const initialLock = await asyncmux(target);
    const controller = new AbortController();

    // 実行
    const pendingLockPromise = asyncmux(target, controller.signal);
    controller.abort("Timeout");

    // 検証
    await expect(pendingLockPromise).rejects.toBe("Timeout");

    initialLock.release();
    const nextLock = await asyncmux(target);
    expect(nextLock.released).toBe(false);
    nextLock.release();
  });
});

describe("デコレーター機能", () => {
  test("メソッドにデコレーターを付与したとき、排他制御が行われる", async ({ expect }) => {
    // 準備
    class TestService {
      public count = 0;

      @asyncmux
      public async heavyTask(): Promise<void> {
        const current = this.count;
        await sleep(50);
        this.count = current + 1;
      }
    }
    const service = new TestService();

    // 実行
    await Promise.all([service.heavyTask(), service.heavyTask()]);

    // 検証
    expect(service.count).toBe(2);
  });

  test("読み取り専用デコレーターを付与したとき、並行実行が可能である", async ({ expect }) => {
    // 準備
    let activeCount = 0;
    let maxActiveCount = 0;

    class TestService {
      @asyncmux.readonly
      public async sharedTask(): Promise<void> {
        activeCount++;
        maxActiveCount = Math.max(maxActiveCount, activeCount);
        await sleep(50);
        activeCount--;
      }
    }
    const service = new TestService();

    // 実行
    await Promise.all([service.sharedTask(), service.sharedTask()]);

    // 検証
    expect(maxActiveCount).toBe(2);
  });

  test("ステージ 3 以前のデコレーターしか利用できない環境では DecoratorSupportError が投げられる", ({
    expect,
  }) => {
    // 準備
    const invalidContext = "invalid_context";

    // 実行
    const act = (): void => {
      asyncmux(invalidMethod, invalidContext);
    };

    // 検証
    expect(act).toThrow(DecoratorSupportError);
  });
});

describe("境界値・異常系", () => {
  test("メソッドが例外を投げたとき、確実にロックが解放される", async ({ expect }) => {
    // 準備
    class ErrorService {
      @asyncmux
      public async failTask(): Promise<void> {
        await Promise.resolve();
        throw new Error("Failure");
      }
    }
    const service = new ErrorService();

    // 実行
    const failed = service.failTask();

    // 検証
    await expect(failed).rejects.toThrow("Failure");

    const nextLock = await asyncmux(service);
    expect(nextLock.released).toBe(false);
    nextLock.release();
  });

  test("異なるオブジェクトへのロック要求は、互いに干渉しない", async ({ expect }) => {
    // 準備
    const objA = {};
    const objB = {};
    const lockA = await asyncmux(objA);

    // 実行
    const lockB = await asyncmux(objB);

    // 検証
    expect(lockB.released).toBe(false);

    lockA.release();
    lockB.release();
  });

  test("高負荷状態で多数のリクエストを発行したとき、整合性が保たれる", async ({ expect }) => {
    // 準備
    const target = {};
    const results: number[] = [];
    const count = 100;

    // 実行
    const tasks = Array.from({ length: count }).map((_, i) =>
      (async () => {
        const lock = await asyncmux(target);
        results.push(i);
        lock.release();
      })(),
    );
    await Promise.all(tasks);

    // 検証
    expect(results).toHaveLength(count);
    expect(new Set(results).size).toBe(count);
  });
});

describe("再入の検出", () => {
  test("書き込みロック保持中に書き込みロックを要求したとき、ReentrantLockError が投げられる", async ({
    expect,
  }) => {
    // 準備
    class TestService {
      @asyncmux
      public async inner(): Promise<void> {}

      @asyncmux
      public async outer(): Promise<void> {
        await this.inner();
      }
    }
    const service = new TestService();

    // 実行
    const promise = service.outer();

    // 検証
    await expect(promise).rejects.toThrow(ReentrantLockError);
  });

  test("書き込みロック保持中に読み取りロックを要求したとき、ReentrantLockError が投げられる", async ({
    expect,
  }) => {
    // 準備
    class TestService {
      @asyncmux.readonly
      public async inner(): Promise<void> {}

      @asyncmux
      public async outer(): Promise<void> {
        await this.inner();
      }
    }
    const service = new TestService();

    // 実行
    const promise = service.outer();

    // 検証
    await expect(promise).rejects.toThrow(ReentrantLockError);
  });

  test("読み取りロック保持中に書き込みロックを要求したとき、ReentrantLockError が投げられる", async ({
    expect,
  }) => {
    // 準備
    class TestService {
      @asyncmux
      public async inner(): Promise<void> {}

      @asyncmux.readonly
      public async outer(): Promise<void> {
        await this.inner();
      }
    }
    const service = new TestService();

    // 実行
    const promise = service.outer();

    // 検証
    await expect(promise).rejects.toThrow(ReentrantLockError);
  });

  test("読み取りロック同士の再入は共有ロックとして許可される", async ({ expect }) => {
    // 準備
    const logs: string[] = [];
    class TestService {
      @asyncmux.readonly
      public async inner(ms: number, id: string): Promise<void> {
        await sleep(ms);
        logs.push(`inner ${id}`);
      }

      @asyncmux.readonly
      public async outer(): Promise<void> {
        await Promise.all([this.inner(100, "A"), this.inner(50, "B")]);
        logs.push("outer done");
      }
    }
    const service = new TestService();

    // 実行
    await service.outer();

    // 検証
    expect(logs).toStrictEqual(["inner B", "inner A", "outer done"]);
  });

  test("関数形 API による再取得も検出される", async ({ expect }) => {
    // 準備
    class TestService {
      @asyncmux
      public async outer(): Promise<void> {
        using _lock = await asyncmux(this);
      }
    }
    const service = new TestService();

    // 実行
    const promise = service.outer();

    // 検証
    await expect(promise).rejects.toThrow(ReentrantLockError);
  });

  test.skipIf(!supportsAsyncContext)("await をまたいだ再入も検出される", async ({ expect }) => {
    // 準備
    class TestService {
      @asyncmux
      public async inner(): Promise<void> {}

      @asyncmux
      public async outer(): Promise<void> {
        await sleep(20);

        await this.inner();
      }
    }
    const service = new TestService();

    // 実行
    const promise = service.outer();

    // 検証
    await expect(promise).rejects.toThrow(ReentrantLockError);
  });

  test.skipIf(!supportsAsyncContext)(
    "複数インスタンス間の循環待ちも検出される",
    async ({ expect }) => {
      // 準備
      class A {
        @asyncmux
        public async m(b: B): Promise<void> {
          await b.m(this);
        }
      }
      class B {
        @asyncmux
        public async m(a: A): Promise<void> {
          await a.m(b2);
        }
      }
      const b2 = new B();

      // 実行
      const error = await new A().m(new B()).then(
        () => null,
        (error_: unknown) => error_,
      );

      // 検証
      expect(error).toBeInstanceOf(ReentrantLockError);
    },
  );
});

describe("再入と通常の競合の区別", () => {
  test("別タスクからの書き込みロック要求はエラーにならず待機する", async ({ expect }) => {
    // 準備
    class TestService {
      @asyncmux
      public async w(ms: number): Promise<number> {
        await sleep(ms);

        return ms;
      }
    }
    const service = new TestService();

    // 実行
    const results = await Promise.all([service.w(50), service.w(0), service.w(10)]);

    // 検証
    expect(results).toStrictEqual([50, 0, 10]);
  });
});

describe("デバッグログ出力と待機キューのエッジケース", () => {
  test("デバッグログ有効時に書き込み・読み取り・ブロック・中断・再入が動作する", async ({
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
      const target = {};
      const aborted = new AbortController();
      aborted.abort("pre");

      // 実行
      await expect(asyncmux(target, aborted.signal)).rejects.toBe("pre");

      const w1 = await asyncmux(target);
      const cancelAc = new AbortController();
      const rCancelled = asyncmux.readonly(target, cancelAc.signal);
      const rWait = asyncmux.readonly(target);
      const wWait = asyncmux(target);

      cancelAc.abort("mid");
      await expect(rCancelled).rejects.toBe("mid");

      w1.release();
      const rLock = await rWait;
      rLock.release();
      const w2 = await wWait;
      w2.release();

      // 検証
      expect(records.length).toBeGreaterThan(0);
    } finally {
      resetSync();
    }
  });

  test("AbortSignal 付きで取得したロックは取得後に中断しても影響しない", async ({ expect }) => {
    // 準備
    const target = {};
    const ac = new AbortController();

    // 実行
    const wLock = await asyncmux(target, ac.signal);
    ac.abort("after");
    wLock.release();

    const rAc = new AbortController();
    const rLock = await asyncmux.readonly(target, rAc.signal);
    rAc.abort("after-read");
    rLock.release();

    // 検証
    expect(wLock.released).toBe(true);
    expect(rLock.released).toBe(true);
  });

  test("キュー経由で取得した書き込み・読み取りロックの abort リスナーは once: true で登録され取得時に解除される", async ({
    expect,
  }) => {
    // 準備
    const target = {};
    const holder = await asyncmux(target);
    const wCtrl = new AbortController();
    const rCtrl = new AbortController();
    using wAdd = vi.spyOn(wCtrl.signal, "addEventListener");
    using wRemove = vi.spyOn(wCtrl.signal, "removeEventListener");
    using rAdd = vi.spyOn(rCtrl.signal, "addEventListener");
    using rRemove = vi.spyOn(rCtrl.signal, "removeEventListener");

    // 実行
    const wPending = asyncmux(target, wCtrl.signal);
    const rPending = asyncmux.readonly(target, rCtrl.signal);
    holder.release();

    const wLock = await wPending;
    expect(wAdd).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
    expect(wRemove).toHaveBeenCalledWith("abort", wAdd.mock.calls[0]?.[1]);
    wLock.release();

    const rLock = await rPending;
    expect(rAdd).toHaveBeenCalledWith("abort", expect.any(Function), { once: true });
    expect(rRemove).toHaveBeenCalledWith("abort", rAdd.mock.calls[0]?.[1]);
    rLock.release();
  });

  test("待機中の書き込みロックを中断すると後続の読み取りロックが即座に取得される", async ({
    expect,
  }) => {
    // 準備
    const target = {};
    const rHolder = await asyncmux.readonly(target);
    const wCtrl = new AbortController();

    // 実行
    const wPending = asyncmux(target, wCtrl.signal);
    let r2Acquired = false;
    const r2Pending = asyncmux.readonly(target).then((lock) => {
      r2Acquired = true;
      return lock;
    });
    await sleep(10);
    expect(r2Acquired).toBe(false);

    wCtrl.abort("abort-writer");
    await expect(wPending).rejects.toBe("abort-writer");
    const r2 = await r2Pending;

    // 検証
    expect(r2Acquired).toBe(true);
    r2.release();
    rHolder.release();
  });

  test("addInitializer が関数でないデコレーターコンテキストは DecoratorSupportError を投げ、不正な signal オブジェクトは無視する", async ({
    expect,
  }) => {
    // デコレーターコンテキスト検証
    expect(() => asyncmux(dummyAsyncMethod, { addInitializer: "not-a-function" })).toThrow(
      DecoratorSupportError,
    );

    // 不正な signal 形状の無視検証
    const target1 = {};
    const target2 = {};
    const badSignal1 = new Proxy(new AbortController().signal, {
      get(_obj, prop) {
        if (prop === "aborted") {
          return "yes";
        }

        return () => {};
      },
    });
    const badSignal2 = new Proxy(new AbortController().signal, {
      get(_obj, prop) {
        if (prop === "aborted") {
          return false;
        }

        return "nope";
      },
    });
    const lock1 = await asyncmux(target1, badSignal1);
    const lock2 = await asyncmux.readonly(target2, badSignal2);
    expect(lock1.released).toBe(false);
    expect(lock2.released).toBe(false);
    lock1.release();
    lock2.release();
  });
});
