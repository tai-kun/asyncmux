import { createDeferred } from "./_deferred.js";
import log, { isLogDebugEnabled } from "./_logger.js";
import { createReentrancyGuard } from "./_reentrancy.js";
import type { LockType, ReentrancyGuard, ReentrancyHandle } from "./_reentrancy.js";
import AsyncmuxLock from "./asyncmux-lock.js";

interface LockRequest {
  readonly key: string | null;
  readonly reentrancy: ReentrancyHandle | undefined;
  reject: (ex: unknown) => void;
  resolve: (lock: AsyncmuxLock) => void;
  readonly type: LockType;
}

const reentrancyGuard: ReentrancyGuard | undefined = createReentrancyGuard();

function max(a: number, b: number): number {
  return a > b ? a : b;
}

class LockState {
  #globalReaderCount: number;
  #globalWriterCount: number;
  #localReaderCountMap: Map<string, number>;
  #localWriterCountMap: Map<string, number>;

  public constructor() {
    this.#globalWriterCount = 0;
    this.#globalReaderCount = 0;
    this.#localWriterCountMap = new Map();
    this.#localReaderCountMap = new Map();
  }

  public add(req: LockRequest): void {
    if (req.key === null) {
      if (req.type === "W") {
        this.#globalWriterCount++;
      } else {
        this.#globalReaderCount++;
      }
    } else if (req.type === "W") {
      this.#localWriterCountMap.set(req.key, (this.#localWriterCountMap.get(req.key) ?? 0) + 1);
    } else {
      this.#localReaderCountMap.set(req.key, (this.#localReaderCountMap.get(req.key) ?? 0) + 1);
    }
  }

  public conflicts(req: LockRequest): boolean {
    if (req.type === "W") {
      if (req.key === null) {
        return (
          this.#globalWriterCount > 0 ||
          this.#globalReaderCount > 0 ||
          this.#localWriterCountMap.size > 0 ||
          this.#localReaderCountMap.size > 0
        );
      }

      return (
        this.#globalWriterCount > 0 ||
        this.#globalReaderCount > 0 ||
        (this.#localWriterCountMap.get(req.key) ?? 0) > 0 ||
        (this.#localReaderCountMap.get(req.key) ?? 0) > 0
      );
    }

    if (req.key === null) {
      return this.#globalWriterCount > 0 || this.#localWriterCountMap.size > 0;
    }

    return this.#globalWriterCount > 0 || (this.#localWriterCountMap.get(req.key) ?? 0) > 0;
  }

  public remove(req: LockRequest): void {
    if (req.key === null) {
      if (req.type === "W") {
        this.#globalWriterCount = max(0, this.#globalWriterCount - 1);
      } else {
        this.#globalReaderCount = max(0, this.#globalReaderCount - 1);
      }
    } else {
      const countMap = req.type === "W" ? this.#localWriterCountMap : this.#localReaderCountMap;
      const count = (countMap.get(req.key) ?? 0) - 1;
      if (count <= 0) {
        countMap.delete(req.key);
      } else {
        countMap.set(req.key, count);
      }
    }
  }

  public snapshot() {
    return {
      global: {
        R: this.#globalReaderCount,
        W: this.#globalWriterCount,
      },
      localR: Object.fromEntries(this.#localReaderCountMap),
      localW: Object.fromEntries(this.#localWriterCountMap),
    };
  }
}

export type AsyncmuxLockOptions = {
  readonly key?: string | undefined;
  readonly signal?: AbortSignal | undefined;
};

export type AsyncmuxOptions = {
  /**
   * 再入（同じ非同期コンテキストで保持中のロックと競合するロックの要求）を禁止するかどうかです。
   *
   * `true` の場合、競合する要求に対して同期的に `ReentrantLockError` を投げます。
   *
   * 同じ同期実行内で開始された並行タスクからの要求は、再入として扱われません。
   *
   * `node:async_hooks` の `AsyncLocalStorage` を利用できない環境では、この設定は無視されます。
   */
  readonly preventReentrancy?: boolean | undefined;
};

/**
 * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html)
 */
export default class Asyncmux {
  readonly #activeState: LockState;
  #isProcessing: boolean;
  #needsRecheck: boolean;
  readonly #pendingState: LockState;
  readonly #preventsReentrancy: boolean;
  #queue: LockRequest[];
  #queueSwap: LockRequest[];

  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html)
   *
   * @param options インスタンスのオプションです。
   */
  public constructor(options: AsyncmuxOptions = {}) {
    this.#preventsReentrancy = options.preventReentrancy ?? false;
    this.#queue = [];
    this.#queueSwap = [];
    this.#activeState = new LockState();
    this.#pendingState = new LockState();
    this.#isProcessing = false;
    this.#needsRecheck = false;
  }

  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-lock)
   */
  public lock(): Promise<AsyncmuxLock>;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-lock-key)
   */
  public lock(key: string): Promise<AsyncmuxLock>;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-lock-options)
   */
  public lock(options: AsyncmuxLockOptions): Promise<AsyncmuxLock>;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-lock)
   */
  public lock(keyOrOptions?: string | AsyncmuxLockOptions): Promise<AsyncmuxLock>;
  public lock(arg0: string | AsyncmuxLockOptions | undefined = {}): Promise<AsyncmuxLock> {
    const { key = null, signal } = typeof arg0 === "string" ? { key: arg0 } : arg0;

    return this.#enqueue("W", key, signal);
  }

  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-rlock)
   */
  public rLock(): Promise<AsyncmuxLock>;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-rlock-key)
   */
  public rLock(key: string): Promise<AsyncmuxLock>;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-rlock-options)
   */
  public rLock(options: AsyncmuxLockOptions): Promise<AsyncmuxLock>;
  /**
   * [API Reference](https://tai-kun.github.io/asyncmux/reference/general-utilities.html#mux-rlock)
   */
  public rLock(keyOrOptions?: string | AsyncmuxLockOptions): Promise<AsyncmuxLock>;
  public rLock(arg0: string | AsyncmuxLockOptions | undefined = {}): Promise<AsyncmuxLock> {
    const { key = null, signal } = typeof arg0 === "string" ? { key: arg0 } : arg0;

    return this.#enqueue("R", key, signal);
  }

  #createLock(req: LockRequest): AsyncmuxLock {
    return new AsyncmuxLock(() => {
      if (isLogDebugEnabled()) {
        log.debug("Releasing lock: type={type}, key={key}", {
          key: req.key,
          type: req.type,
        });
      }

      this.#activeState.remove(req);
      req.reentrancy?.unmarkHeld();

      if (isLogDebugEnabled()) {
        log.debug("State after release: {state}", { state: this.#activeState.snapshot() });
      }

      this.#tryAcquire();
    });
  }

  #enqueue(
    type: LockType,
    key: string | null,
    signal: AbortSignal | undefined,
  ): Promise<AsyncmuxLock> {
    const reentrancy =
      this.#preventsReentrancy && reentrancyGuard
        ? reentrancyGuard.enter(this, type, key)
        : undefined;

    if (signal?.aborted) {
      if (isLogDebugEnabled()) {
        log.debug("Request immediately rejected due to aborted signal");
      }

      return Promise.reject(signal.reason);
    }

    if (isLogDebugEnabled()) {
      log.debug("Enqueueing request: type={type}, key={key}", {
        key,
        type,
      });
    }

    const { reject, promise, resolve } = createDeferred<AsyncmuxLock>();
    const req: LockRequest = {
      key,
      type,
      reject,
      resolve,
      reentrancy,
    };

    if (signal) {
      const handleAbort = (): void => {
        if (isLogDebugEnabled()) {
          log.debug("Abort triggered for request: type={type}, key={key}", {
            key,
            type,
          });
        }

        const idx = this.#queue.indexOf(req);
        if (idx !== -1) {
          this.#queue.splice(idx, 1);
          this.#pendingState.remove(req);
          reject(signal.reason);
          this.#tryAcquire();
        }
      };

      signal.addEventListener("abort", handleAbort, { once: true });

      req.resolve = (lock: AsyncmuxLock): void => {
        signal.removeEventListener("abort", handleAbort);
        resolve(lock);
      };
      req.reject = (ex: unknown): void => {
        signal.removeEventListener("abort", handleAbort);
        reject(ex);
      };
    }

    if (!this.#activeState.conflicts(req) && !this.#pendingState.conflicts(req)) {
      this.#activeState.add(req);
      req.reentrancy?.markHeld();
      req.resolve(this.#createLock(req));

      return promise;
    }

    this.#pendingState.add(req);
    this.#queue.push(req);

    return promise;
  }

  #tryAcquire(): void {
    if (this.#isProcessing) {
      if (isLogDebugEnabled()) {
        log.debug("Already processing. Setting recheck flag.");
      }

      this.#needsRecheck = true;

      return;
    }

    if (isLogDebugEnabled()) {
      log.debug("Starting tryAcquire. Current queue length: {length}", {
        length: this.#queue.length,
      });
    }

    this.#isProcessing = true;
    try {
      do {
        this.#needsRecheck = false;

        const queue = this.#queue;
        const nextQueue = this.#queueSwap;
        nextQueue.length = 0;

        let queueState: LockState | null = null;

        let i = 0;
        while (i < queue.length) {
          const req = queue[i];
          i++;

          if (req === undefined) {
            continue;
          }

          const conflictWithActive = this.#activeState.conflicts(req);
          const conflictWithQueue = queueState !== null && queueState.conflicts(req);

          if (!conflictWithActive && !conflictWithQueue) {
            if (isLogDebugEnabled()) {
              log.debug("Lock acquired: type={type}, key={key}", {
                key: req.key,
                type: req.type,
              });
            }

            this.#activeState.add(req);
            this.#pendingState.remove(req);
            req.reentrancy?.markHeld();

            req.resolve(this.#createLock(req));
          } else {
            (queueState ??= new LockState()).add(req);
            nextQueue.push(req);

            if (req.type === "W" && req.key === null) {
              while (i < queue.length) {
                const remaining = queue[i];
                if (remaining !== undefined) {
                  nextQueue.push(remaining);
                }

                i++;
              }

              break;
            }
          }
        }

        if (nextQueue.length < queue.length) {
          this.#queue = nextQueue;
          this.#queueSwap = queue;
        }
      } while (this.#needsRecheck);
    } finally {
      this.#isProcessing = false;

      if (isLogDebugEnabled()) {
        log.debug("Finished tryAcquire cycle. Remaining queue: {length}", {
          length: this.#queue.length,
        });
      }
    }
  }
}
