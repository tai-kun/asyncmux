import { test, describe } from "vite-plus/test";

import Asyncmux from "../src/asyncmux.js";

async function sequential(mux: Asyncmux, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const lock = await mux.lock();
    lock.release();
  }
}

async function contended(mux: Asyncmux, workers: number, count: number): Promise<void> {
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let i = 0; i < count; i++) {
        const lock = await mux.lock("shared");
        lock.release();
      }
    }),
  );
}

async function queued(mux: Asyncmux, n: number): Promise<void> {
  const holder = await mux.lock();
  const promises: Promise<void>[] = [];
  for (let i = 0; i < n; i++) {
    promises.push(
      (i & 1) === 0 ? mux.lock().then((l) => l.release()) : mux.rLock().then((l) => l.release()),
    );
  }

  holder.release();
  await Promise.all(promises);
}

describe("A. uncontended", () => {
  const mux = new Asyncmux();

  test("lock / release (no key)", async ({ bench }) => {
    await bench("lock / release (no key)", async () => {
      const lock = await mux.lock();
      lock.release();
    }).run();
  });

  test("lock / release (key)", async ({ bench }) => {
    await bench("lock / release (key)", async () => {
      const lock = await mux.lock("key");
      lock.release();
    }).run();
  });

  test("rLock / release", async ({ bench }) => {
    await bench("rLock / release", async () => {
      const lock = await mux.rLock();
      lock.release();
    }).run();
  });

  test("rLock / release (key)", async ({ bench }) => {
    await bench("rLock / release (key)", async () => {
      const lock = await mux.rLock("key");
      lock.release();
    }).run();
  });
});

describe("B. low contention", () => {
  test("2 workers x 4 ops (same key)", async ({ bench }) => {
    await bench("2 workers x 4 ops (same key)", async () => {
      await contended(new Asyncmux(), 2, 4);
    }).run();
  });

  test("2 workers x 16 ops (same key)", async ({ bench }) => {
    await bench("2 workers x 16 ops (same key)", async () => {
      await contended(new Asyncmux(), 2, 16);
    }).run();
  });
});

describe("C. high contention", () => {
  test("32 concurrent requests (no key)", async ({ bench }) => {
    await bench("32 concurrent requests (no key)", async () => {
      const mux = new Asyncmux();
      await Promise.all(Array.from({ length: 32 }, () => mux.lock().then((l) => l.release())));
    }).run();
  });

  test("128 concurrent requests (same key)", async ({ bench }) => {
    await bench("128 concurrent requests (same key)", async () => {
      const mux = new Asyncmux();
      await Promise.all(
        Array.from({ length: 128 }, () => mux.lock("shared").then((l) => l.release())),
      );
    }).run();
  });
});

describe("D. repeated lock/unlock", () => {
  test("sequential x 16", async ({ bench }) => {
    await bench("sequential x 16", async () => {
      await sequential(new Asyncmux(), 16);
    }).run();
  });

  test("sequential x 64", async ({ bench }) => {
    await bench("sequential x 64", async () => {
      await sequential(new Asyncmux(), 64);
    }).run();
  });
});

describe("E. queued operations", () => {
  test("drain 50 queued R/W requests", async ({ bench }) => {
    await bench("drain 50 queued R/W requests", async () => {
      await queued(new Asyncmux(), 50);
    }).run();
  });

  test("drain 200 queued R/W requests", async ({ bench }) => {
    await bench("drain 200 queued R/W requests", async () => {
      await queued(new Asyncmux(), 200);
    }).run();
  });
});

describe("F. error path", () => {
  const mux = new Asyncmux();

  test("double release (throws LockReleasedError)", async ({ bench }) => {
    await bench("double release (throws LockReleasedError)", async () => {
      const lock = await mux.lock();
      lock.release();
      try {
        lock.release();
      } catch {
        // 二重解放エラーの計測パスのため例外を握りつぶす。
      }
    }).run();
  });

  test("immediately aborted signal (rejects)", async ({ bench }) => {
    await bench("immediately aborted signal (rejects)", async () => {
      const localMux = new Asyncmux();
      const controller = new AbortController();
      controller.abort();
      try {
        await localMux.lock({ signal: controller.signal });
      } catch {
        // 即時中断エラーの計測パスのため例外を握りつぶす。
      }
    }).run();
  });
});

describe("G. cancellation", () => {
  test("abort while waiting in queue", async ({ bench }) => {
    await bench("abort while waiting in queue", async () => {
      const mux = new Asyncmux();
      const holder = await mux.lock();
      const controller = new AbortController();
      const promise = mux.lock({ signal: controller.signal }).catch(() => {});
      controller.abort();
      await promise;
      holder.release();
    }).run();
  });
});

describe("H. realistic workload", () => {
  test("reader-writer cache access (12R + 3W + global W)", async ({ bench }) => {
    await bench("reader-writer cache access (12R + 3W + global W)", async () => {
      const mux = new Asyncmux();
      const tasks: Promise<void>[] = [];
      for (let k = 0; k < 12; k++) {
        tasks.push(mux.rLock(`cache-${k % 4}`).then((l) => l.release()));
      }

      for (let k = 0; k < 3; k++) {
        tasks.push(mux.lock(`cache-${k}`).then((l) => l.release()));
      }

      tasks.push(mux.lock().then((l) => l.release()));
      await Promise.all(tasks);
    }).run();
  });
});
