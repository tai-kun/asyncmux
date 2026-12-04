import { LockReleasedError } from "./errors.js";

/**
 * 獲得したロックを表すオブジェクトです。`release()` または `using` 構文で解放します。
 */
export default class AsyncmuxLock {
  #releaseFn: (() => void) | null;

  /**
   * @internal
   */
  public constructor(releaseFn: () => void) {
    this.#releaseFn = releaseFn;
  }

  /**
   * ロックが解放済みかどうかを返します。
   */
  public get released(): boolean {
    return this.#releaseFn === null;
  }

  /**
   * 保持しているロックを解放します。すでに解放済みの場合は `LockReleasedError` を投げます。
   */
  public release(): void {
    if (this.#releaseFn === null) {
      throw new LockReleasedError();
    }

    try {
      this.#releaseFn();
    } finally {
      this.#releaseFn = null;
    }
  }

  /**
   * `using` 構文でスコープを抜ける際にロックを解放します。すでに解放済みの場合は何もしません。
   */
  public [Symbol.dispose](): void {
    if (this.#releaseFn === null) {
      return;
    }

    this.release();
  }
}
