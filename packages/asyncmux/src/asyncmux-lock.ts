import { LockReleasedError } from "./errors.js";

export default class AsyncmuxLock {
  #releaseFn: (() => void) | null;

  /**
   * @internal
   */
  public constructor(releaseFn: () => void) {
    this.#releaseFn = releaseFn;
  }

  public get released(): boolean {
    return this.#releaseFn === null;
  }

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

  public [Symbol.dispose](): void {
    if (this.#releaseFn === null) {
      return;
    }

    this.release();
  }
}
