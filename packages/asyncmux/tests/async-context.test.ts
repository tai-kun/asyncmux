import { vi, test, describe } from "vite-plus/test";

import { createAsyncContextStorage } from "../src/_async-context.js";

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

function withProcess<TResult>(processValue: unknown, callback: () => TResult): TResult {
  vi.stubGlobal("process", processValue);

  try {
    return callback();
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("createAsyncContextStorage", () => {
  test("process が存在しない環境では undefined を返す", ({ expect }) => {
    const storage = withProcess(undefined, () => createAsyncContextStorage());

    expect(storage).toBeUndefined();
  });

  test("process.getBuiltinModule が存在しない場合は undefined を返す", ({ expect }) => {
    const storage = withProcess({}, () => createAsyncContextStorage());

    expect(storage).toBeUndefined();
  });

  test("getBuiltinModule が例外を投げる場合は undefined を返す", ({ expect }) => {
    const storage = withProcess(
      {
        getBuiltinModule: () => {
          throw new Error("利用できません");
        },
      },
      () => createAsyncContextStorage(),
    );

    expect(storage).toBeUndefined();
  });

  test("getBuiltinModule の戻り値が AsyncLocalStorage を持たない場合は undefined を返す", ({
    expect,
  }) => {
    for (const asyncHooks of [undefined, null, {}, { AsyncLocalStorage: "invalid" }]) {
      const storage = withProcess(
        {
          getBuiltinModule: () => asyncHooks,
        },
        () => createAsyncContextStorage(),
      );

      expect(storage).toBeUndefined();
    }
  });

  test("AsyncLocalStorage を利用できる場合はストレージを作成する", ({ expect }) => {
    const storage = withProcess(
      {
        getBuiltinModule: () => ({ AsyncLocalStorage: FakeAsyncLocalStorage }),
      },
      () => createAsyncContextStorage<string>(),
    );

    expect(storage).toBeInstanceOf(FakeAsyncLocalStorage);
    expect(storage?.getStore()).toBeUndefined();
  });
});
