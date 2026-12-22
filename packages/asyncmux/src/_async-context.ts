export interface IAsyncContextStorage<TStore> {
  enterWith(store: TStore): void;
  getStore(): TStore | undefined;
  run<TResult>(store: TStore, callback: () => TResult): TResult;
}

interface IAsyncLocalStorageConstructor<TStore> {
  new (): IAsyncContextStorage<TStore>;
}

interface IAsyncHooksModule<TStore> {
  AsyncLocalStorage: IAsyncLocalStorageConstructor<TStore>;
}

interface IProcessWithBuiltinModule<TStore> {
  getBuiltinModule?(id: "node:async_hooks"): IAsyncHooksModule<TStore> | undefined;
}

export function createAsyncContextStorage<TStore>(): IAsyncContextStorage<TStore> | null {
  try {
    const proc = (globalThis as { process?: IProcessWithBuiltinModule<TStore> }).process;
    const asyncHooks = proc?.getBuiltinModule?.("node:async_hooks");
    if (asyncHooks && typeof asyncHooks.AsyncLocalStorage === "function") {
      return new asyncHooks.AsyncLocalStorage();
    }
  } catch {
    // node:async_hooks を利用できない環境では非同期コンテキスト追跡を無効にします。
  }

  return null;
}
