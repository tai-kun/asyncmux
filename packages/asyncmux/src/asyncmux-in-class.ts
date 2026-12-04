/* oxlint-disable quality/no-object-parameters -- WeakMap のキーとして任意のオブジェクトを受け付ける公開 API のため */
import { createAsyncContextStorage } from "./_async-context.js";
import type { AsyncContextStorage } from "./_async-context.js";
import { createDeferred } from "./_deferred.js";
import log, { isLogDebugEnabled } from "./_logger.js";
import AsyncmuxLock from "./asyncmux-lock.js";
import { ReentrantLockError, DecoratorSupportError } from "./errors.js";

type LockType = "R" | "W";

/**
 * ロック対象となる任意のオブジェクトを表します（WeakMap のキーとして利用します）。
 */
export type LockTarget = object;

interface LockRequest {
  handleAbort?: () => void;
  reject: (ex: unknown) => void;
  resolve: (lock: AsyncmuxLock) => void;
  signal: AbortSignal | undefined;
  type: LockType;
}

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

function getOrCreateState(this_: LockTarget): MutexState {
  let state = stateMap.get(this_);
  if (!state) {
    state = new MutexState();
    stateMap.set(this_, state);
  }

  return state;
}

type LockStackMap = Map<LockTarget, LockType[]>;

interface ReentrancyTracker {
  getStack(target: LockTarget): readonly LockType[] | undefined;
  run<T>(target: LockTarget, type: LockType, callback: () => T): T;
}

class AsyncContextTracker implements ReentrancyTracker {
  #storage: AsyncContextStorage<LockStackMap>;

  public constructor(storage: AsyncContextStorage<LockStackMap>) {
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

class SyncStackTracker implements ReentrancyTracker {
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

function createTracker(): ReentrancyTracker {
  const storage = createAsyncContextStorage<LockStackMap>();

  if (storage) {
    return new AsyncContextTracker(storage);
  }

  return new SyncStackTracker();
}

const tracker: ReentrancyTracker = createTracker();

function assertNotReentrant(type: LockType, this_: LockTarget): void {
  const stack = tracker.getStack(this_);
  if (stack && stack.length > 0 && (stack.includes("W") || type === "W")) {
    if (isLogDebugEnabled()) {
      log.debug("Reentrant lock request detected: type={type}", { type });
    }

    throw new ReentrantLockError();
  }
}

function processQueue(this_: LockTarget, state: MutexState): void {
  if (isLogDebugEnabled()) {
    log.debug("Processing queue. Current state: {state}", { state: state.snapshot() });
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
          log.debug("Write lock ACQUIRED.");
        }

        if (req.signal && req.handleAbort) {
          req.signal.removeEventListener("abort", req.handleAbort);
        }

        req.resolve(createLock(this_, state, "W"));
      } else {
        if (isLogDebugEnabled()) {
          log.debug("Write lock blocked. Waiting...");
        }

        break;
      }
    } else if (!state.writing) {
      state.queue.shift();
      state.readerCount++;

      if (isLogDebugEnabled()) {
        log.debug("Read lock ACQUIRED. Total readers: {count}", { count: state.readerCount });
      }

      if (req.signal && req.handleAbort) {
        req.signal.removeEventListener("abort", req.handleAbort);
      }

      req.resolve(createLock(this_, state, "R"));
    } else {
      if (isLogDebugEnabled()) {
        log.debug("Read lock blocked by writer. Waiting...");
      }

      break;
    }
  }
}

function createLock(this_: LockTarget, state: MutexState, type: LockType): AsyncmuxLock {
  return new AsyncmuxLock(() => {
    if (isLogDebugEnabled()) {
      log.debug("Releasing {kind} lock.", { kind: type === "W" ? "Write" : "Read" });
    }

    if (type === "W") {
      state.writing = false;
      processQueue(this_, state);
    } else {
      state.readerCount--;
      if (state.readerCount === 0) {
        processQueue(this_, state);
      }
    }

    if (state.readerCount === 0 && !state.writing && state.queue.length === 0) {
      if (isLogDebugEnabled()) {
        log.debug("State is idle. Cleaning up stateMap.");
      }

      stateMap.delete(this_);
    }
  });
}

function requestLock(
  type: LockType,
  this_: LockTarget,
  signal?: AbortSignal,
): Promise<AsyncmuxLock> {
  if (isLogDebugEnabled()) {
    log.debug("Requesting {kind} lock.", { kind: type === "W" ? "Write" : "Read" });
  }

  assertNotReentrant(type, this_);

  if (signal?.aborted) {
    if (isLogDebugEnabled()) {
      log.debug("Request aborted immediately (signal already aborted).");
    }

    return Promise.reject(signal.reason);
  }

  const { reject, promise, resolve } = createDeferred<AsyncmuxLock>();
  const req: LockRequest = {
    type,
    reject,
    signal,
    resolve,
  };
  const state = getOrCreateState(this_);

  if (signal) {
    req.handleAbort = (): void => {
      const idx = state.queue.indexOf(req);
      if (idx !== -1) {
        if (isLogDebugEnabled()) {
          log.debug("Request CANCELLED via AbortSignal.");
        }

        state.queue.splice(idx, 1);
        reject(signal.reason);
        processQueue(this_, state);
      }
    };

    signal.addEventListener("abort", req.handleAbort, { once: true });
  }

  state.queue.push(req);
  processQueue(this_, state);

  return promise;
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

export interface AsyncClassMethod {
  // oxlint-disable-next-line typescript/no-explicit-any
  (this: any, ...args: any): Promise<any>;
}

function isAsyncClassMethod(value: AsyncClassMethod | LockTarget): value is AsyncClassMethod {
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
  method: AsyncClassMethod,
  context: unknown,
): AsyncClassMethod {
  assertStage3ClassMethodDecoratorSupport(context);

  // oxlint-disable-next-line typescript/no-explicit-any
  return function wrappedClassMethod(this: LockTarget, ...args: any[]): Promise<any> {
    return (async (lockPromise) => {
      const lock = await lockPromise;
      try {
        // oxlint-disable-next-line typescript/no-unsafe-return
        return await tracker.run(this, type, () => method.apply(this, args));
      } finally {
        lock.release();
      }
    })(requestLock(type, this));
  };
}

function asyncmux<TMethod extends AsyncClassMethod>(method: TMethod, context: unknown): TMethod;
function asyncmux(this_: LockTarget, signal?: AbortSignal): Promise<AsyncmuxLock>;
function asyncmux(
  arg0: AsyncClassMethod | LockTarget,
  arg1?: unknown,
): AsyncClassMethod | Promise<AsyncmuxLock> {
  if (isAsyncClassMethod(arg0)) {
    return wrapClassMethod("W", arg0, arg1);
  }

  return requestLock("W", arg0, isAbortSignal(arg1) ? arg1 : undefined);
}

function asyncmuxReadonly<TMethod extends AsyncClassMethod>(
  method: TMethod,
  context: unknown,
): TMethod;
function asyncmuxReadonly(this_: LockTarget, signal?: AbortSignal): Promise<AsyncmuxLock>;
function asyncmuxReadonly(
  arg0: AsyncClassMethod | LockTarget,
  arg1?: unknown,
): AsyncClassMethod | Promise<AsyncmuxLock> {
  if (isAsyncClassMethod(arg0)) {
    return wrapClassMethod("R", arg0, arg1);
  }

  return requestLock("R", arg0, isAbortSignal(arg1) ? arg1 : undefined);
}

/**
 * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities.html)
 */
export interface AsyncmuxDecorator {
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities.html#decorator-asyncmux)
   */
  <TMethod extends AsyncClassMethod>(method: TMethod, context: unknown): TMethod;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities.html#functional-asyncmux)
   */
  (this_: LockTarget, signal?: AbortSignal): Promise<AsyncmuxLock>;
}

/**
 * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities.html)
 */
export interface AsyncmuxInClass extends AsyncmuxDecorator {
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/class-method-utilities.html#decorator-asyncmux-readonly)
   */
  readonly: AsyncmuxDecorator;
}

const asyncmuxInClass: AsyncmuxInClass = /*#__PURE__*/ Object.assign(asyncmux, {
  readonly: asyncmuxReadonly,
});

export default asyncmuxInClass;
