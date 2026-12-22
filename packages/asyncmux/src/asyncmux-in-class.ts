import { createAsyncContextStorage } from "./_async-context.js";
import type { IAsyncContextStorage } from "./_async-context.js";
import { createDeferred } from "./_deferred.js";
import { logger, isLogDebugEnabled } from "./_logging.js";
import AsyncmuxLock from "./asyncmux-lock.js";
import { ReentrantLockError, DecoratorSupportError } from "./errors.js";

type LockType = "R" | "W";

export type LockTarget = object;

type LockRequest = {
  type: LockType;
  reject: (ex: unknown) => void;
  signal: AbortSignal | undefined;
  resolve: (lock: AsyncmuxLock) => void;
  handleAbort?: () => void;
};

class MutexState {
  public queue: LockRequest[];
  public readerCount: number;
  public writing: boolean;

  public constructor() {
    this.queue = [];
    this.writing = false;
    this.readerCount = 0;
  }

  public snapshot() {
    return {
      R: this.readerCount,
      W: this.writing,
      queueN: this.queue.length,
    };
  }
}

const stateMap = new WeakMap<LockTarget, MutexState>();

function getOrCreateState(target: LockTarget): MutexState {
  let state = stateMap.get(target);
  if (!state) {
    state = new MutexState();
    stateMap.set(target, state);
  }

  return state;
}

type LockStackMap = Map<LockTarget, LockType[]>;

interface IReentrancyTracker {
  getStack(target: LockTarget): readonly LockType[] | undefined;
  run<T>(target: LockTarget, type: LockType, callback: () => T): T;
}

class AsyncContextTracker implements IReentrancyTracker {
  #storage: IAsyncContextStorage<LockStackMap>;

  public constructor(storage: IAsyncContextStorage<LockStackMap>) {
    this.#storage = storage;
  }

  public getStack(target: LockTarget): readonly LockType[] | undefined {
    return this.#storage.getStore()?.get(target);
  }

  public run<T>(target: LockTarget, type: LockType, callback: () => T): T {
    const next: LockStackMap = new Map(this.#storage.getStore() ?? []);
    next.set(target, [...(next.get(target) ?? []), type]);

    return this.#storage.run(next, callback);
  }
}

class SyncStackTracker implements IReentrancyTracker {
  #stacks = new WeakMap<LockTarget, LockType[]>();

  public getStack(target: LockTarget): readonly LockType[] | undefined {
    return this.#stacks.get(target);
  }

  public run<T>(target: LockTarget, type: LockType, callback: () => T): T {
    let stack = this.#stacks.get(target);
    if (!stack) {
      stack = [];
      this.#stacks.set(target, stack);
    }

    stack.push(type);
    try {
      return callback();
    } finally {
      stack.pop();
    }
  }
}

function createTracker(): IReentrancyTracker {
  const storage = createAsyncContextStorage<LockStackMap>();
  if (storage) {
    return new AsyncContextTracker(storage);
  }

  return new SyncStackTracker();
}

const tracker: IReentrancyTracker = createTracker();

function assertNotReentrant(type: LockType, target: LockTarget): void {
  const stack = tracker.getStack(target);
  if (stack && stack.length > 0 && (stack.includes("W") || type === "W")) {
    if (isLogDebugEnabled()) {
      logger.debug("Reentrant lock request detected: type={type}", { type });
    }

    throw new ReentrantLockError();
  }
}

function processQueue(target: LockTarget, state: MutexState): void {
  if (isLogDebugEnabled()) {
    logger.debug("Processing queue. Current state: {state}", { state: state.snapshot() });
  }

  while (state.queue.length > 0) {
    const req = state.queue[0];
    if (req === undefined) {
      break;
    }

    if (req.type === "W") {
      if (state.readerCount === 0 && !state.writing) {
        state.queue.shift();
        state.writing = true;

        if (isLogDebugEnabled()) {
          logger.debug("Write lock ACQUIRED.");
        }

        if (req.signal && req.handleAbort) {
          req.signal.removeEventListener("abort", req.handleAbort);
        }

        req.resolve(createLock(target, state, "W"));
      } else {
        if (isLogDebugEnabled()) {
          logger.debug("Write lock blocked. Waiting...");
        }

        break;
      }
    } else if (!state.writing) {
      state.queue.shift();
      state.readerCount++;

      if (isLogDebugEnabled()) {
        logger.debug("Read lock ACQUIRED. Total readers: {count}", { count: state.readerCount });
      }

      if (req.signal && req.handleAbort) {
        req.signal.removeEventListener("abort", req.handleAbort);
      }

      req.resolve(createLock(target, state, "R"));
    } else {
      if (isLogDebugEnabled()) {
        logger.debug("Read lock blocked by writer. Waiting...");
      }

      break;
    }
  }
}

function createLock(target: LockTarget, state: MutexState, type: LockType): AsyncmuxLock {
  return new AsyncmuxLock(() => {
    if (isLogDebugEnabled()) {
      logger.debug("Releasing {kind} lock.", { kind: type === "W" ? "Write" : "Read" });
    }

    if (type === "W") {
      state.writing = false;
      processQueue(target, state);
    } else {
      state.readerCount--;
      if (state.readerCount === 0) {
        processQueue(target, state);
      }
    }

    if (state.readerCount === 0 && !state.writing && state.queue.length === 0) {
      if (isLogDebugEnabled()) {
        logger.debug("State is idle. Cleaning up stateMap.");
      }

      stateMap.delete(target);
    }
  });
}

function requestLock(
  type: LockType,
  target: LockTarget,
  signal?: AbortSignal,
): Promise<AsyncmuxLock> {
  try {
    if (isLogDebugEnabled()) {
      logger.debug("Requesting {kind} lock.", { kind: type === "W" ? "Write" : "Read" });
    }

    assertNotReentrant(type, target);

    if (signal?.aborted) {
      if (isLogDebugEnabled()) {
        logger.debug("Request aborted immediately (signal already aborted).");
      }

      throw signal.reason;
    }

    const { reject, promise, resolve } = createDeferred<AsyncmuxLock>();
    const req: LockRequest = {
      type,
      reject,
      signal,
      resolve,
    };
    const state = getOrCreateState(target);

    if (signal) {
      req.handleAbort = (): void => {
        const idx = state.queue.indexOf(req);
        if (idx !== -1) {
          if (isLogDebugEnabled()) {
            logger.debug("Request CANCELLED via AbortSignal.");
          }

          state.queue.splice(idx, 1);
          reject(signal.reason);
          processQueue(target, state);
        }
      };

      signal.addEventListener("abort", req.handleAbort, { once: true });
    }

    state.queue.push(req);
    processQueue(target, state);

    return promise;
  } catch (error) {
    return Promise.reject(error);
  }
}

function assertStage3ClassMethodDecoratorSupport(
  context: unknown,
): asserts context is ClassMethodDecoratorContext {
  if (
    context &&
    typeof context === "object" &&
    "addInitializer" in context &&
    typeof context.addInitializer === "function"
  ) {
    return;
  }

  throw new DecoratorSupportError();
}

export interface IAsyncClassMethod {
  // oxlint-disable-next-line typescript/no-explicit-any
  (this: any, ...args: any): Promise<any>;
}

function isAsyncClassMethod(value: IAsyncClassMethod | LockTarget): value is IAsyncClassMethod {
  return typeof value === "function";
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    value !== null &&
    typeof value === "object" &&
    "aborted" in value &&
    typeof value.aborted === "boolean" &&
    "addEventListener" in value &&
    typeof value.addEventListener === "function"
  );
}

function wrapClassMethod(
  type: LockType,
  method: IAsyncClassMethod,
  context: unknown,
): IAsyncClassMethod {
  assertStage3ClassMethodDecoratorSupport(context);

  // oxlint-disable-next-line typescript/no-explicit-any
  return function wrappedClassMethod(this: LockTarget, ...args: any[]): Promise<any> {
    return (async (promise) => {
      const lock = await promise;
      try {
        // oxlint-disable-next-line typescript/no-unsafe-return
        return await tracker.run(this, type, () => method.apply(this, args));
      } finally {
        lock.release();
      }
    })(requestLock(type, this));
  };
}

function asyncmux<TMethod extends IAsyncClassMethod>(method: TMethod, context: unknown): TMethod;
function asyncmux(target: LockTarget, signal?: AbortSignal): Promise<AsyncmuxLock>;
function asyncmux(
  arg0: IAsyncClassMethod | LockTarget,
  arg1?: unknown,
): IAsyncClassMethod | Promise<AsyncmuxLock> {
  if (isAsyncClassMethod(arg0)) {
    return wrapClassMethod("W", arg0, arg1);
  }

  return requestLock("W", arg0, isAbortSignal(arg1) ? arg1 : undefined);
}

function asyncmuxReadonly<TMethod extends IAsyncClassMethod>(
  method: TMethod,
  context: unknown,
): TMethod;
function asyncmuxReadonly(target: LockTarget, signal?: AbortSignal): Promise<AsyncmuxLock>;
function asyncmuxReadonly(
  arg0: IAsyncClassMethod | LockTarget,
  arg1?: unknown,
): IAsyncClassMethod | Promise<AsyncmuxLock> {
  if (isAsyncClassMethod(arg0)) {
    return wrapClassMethod("R", arg0, arg1);
  }

  return requestLock("R", arg0, isAbortSignal(arg1) ? arg1 : undefined);
}

/**
 * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities/)
 */
export interface IAsyncmuxDecorator {
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities/#decorator-asyncmux)
   */
  <TMethod extends IAsyncClassMethod>(method: TMethod, context: unknown): TMethod;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities/#functional-asyncmux)
   */
  (target: LockTarget, signal?: AbortSignal): Promise<AsyncmuxLock>;
}

/**
 * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities/)
 */
export interface IAsyncmuxInClass extends IAsyncmuxDecorator {
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities/#decorator-asyncmux-readonly)
   */
  readonly: IAsyncmuxDecorator;
}

const asyncmuxInClass: IAsyncmuxInClass = Object.assign(asyncmux, {
  readonly: asyncmuxReadonly,
});

export default asyncmuxInClass;
