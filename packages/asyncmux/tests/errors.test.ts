import { setGlobalConfig } from "valibot";
import { test, describe, beforeEach } from "vite-plus/test";

import { LockReleasedError, ReentrantLockError, DecoratorSupportError } from "../src/errors.js";

beforeEach(() => {
  setGlobalConfig({ lang: "en" });
});

describe("DecoratorSupportError", () => {
  test("globalThis.Error を継承している", ({ expect }) => {
    // 実行
    const error = new DecoratorSupportError();

    // 検証
    expect(error).toBeInstanceOf(globalThis.Error);
    expect(error.name).toBe("AsyncmuxDecoratorSupportError");
  });

  test("言語別にメッセージが変わる", ({ expect }) => {
    // 実行
    const enMessage = new DecoratorSupportError().message;
    setGlobalConfig({ lang: "ja" });
    const jaMessage = new DecoratorSupportError().message;

    // 検証
    expect(enMessage).toBe("Requires Stage 3 decorator support");
    expect(jaMessage).toBe("ステージ 3 のデコレーターのサポートが必要です");
  });
});

describe("LockReleasedError", () => {
  test("言語別にメッセージが変わる", ({ expect }) => {
    // 実行
    const error = new LockReleasedError();
    const enMessage = error.message;
    setGlobalConfig({ lang: "ja" });
    const jaMessage = error.message;

    // 検証
    expect(error.name).toBe("AsyncmuxLockReleasedError");
    expect(enMessage).toBe("Lock id already released");
    expect(jaMessage).toBe("ロックはすでに解放済みです。");
  });
});

describe("ReentrantLockError", () => {
  test("言語別にメッセージが変わる", ({ expect }) => {
    // 実行
    const error = new ReentrantLockError();
    const enMessage = error.message;
    setGlobalConfig({ lang: "ja" });
    const jaMessage = error.message;

    // 検証
    expect(error.name).toBe("AsyncmuxReentrantLockError");
    expect(enMessage).toBe("Cannot acquire a lock while the same lock is already held");
    expect(jaMessage).toBe("保持中のロックを再度獲得することはできません");
  });
});
