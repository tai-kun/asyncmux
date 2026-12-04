export interface AsyncContextStorage<TStore> {
  enterWith(store: TStore): void;
  getStore(): TStore | undefined;
  run<TResult>(store: TStore, callback: () => TResult): TResult;
}

interface AsyncHooksModule<TStore> {
  AsyncLocalStorage: new () => AsyncContextStorage<TStore>;
}

interface ProcessWithBuiltinModule<TStore> {
  getBuiltinModule?(id: "node:async_hooks"): AsyncHooksModule<TStore> | undefined;
}

export function createAsyncContextStorage<TStore>(): AsyncContextStorage<TStore> | undefined {
  try {
    const proc = (globalThis as { process?: ProcessWithBuiltinModule<TStore> }).process;
    const asyncHooks = proc?.getBuiltinModule?.("node:async_hooks");

    if (asyncHooks && typeof asyncHooks.AsyncLocalStorage === "function") {
      return new asyncHooks.AsyncLocalStorage();
    }
  } catch {
    // node:async_hooks を利用できない環境では非同期コンテキスト追跡を無効にします。
  }

  return undefined;
}
