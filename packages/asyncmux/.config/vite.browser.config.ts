import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";

import proposalDecorators from "./_proposal-decorators.js";

export default defineConfig({
  oxc: { target: "es2020" },
  test: {
    exclude: ["tests/**/*.server.test.ts"],
    include: ["tests/**/*.test.ts"],

    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }, { browser: "firefox" }, { browser: "webkit" }],
    },
    coverage: {
      // node:async_hooks の AsyncLocalStorage に依存する内部モジュールはブラウザーで動作しないため、Node.js テスト側でカバレッジを検証します。
      exclude: ["src/index.ts", "src/_async-context.ts", "src/_reentrancy.ts"],
      include: ["src/**/*.ts"],

      provider: "istanbul",
      reporter: ["text", "json-summary", "html"],
      thresholds: {
        lines: 85,
        branches: 85,
        functions: 85,
        statements: 85,
      },
      reportsDirectory: "./coverage/browser",
    },
  },
  plugins: [proposalDecorators()],
});
