import { mergeConfig, defineConfig } from "vite-plus";

import { browserTestConfig } from "../../../.config/vite.pkg.configs.ts";
import proposalDecorators from "./_proposal-decorators.js";

export default defineConfig(
  mergeConfig(browserTestConfig(import.meta.dirname), {
    test: {
      exclude: ["tests/**/*.server.test.ts"],
      include: ["tests/**/*.test.ts"],
      coverage: {
        // node:async_hooks の AsyncLocalStorage に依存する内部モジュールはブラウザーで動作しないため、Node.js テスト側でカバレッジを検証します。
        exclude: ["src/index.ts", "src/_async-context.ts", "src/_reentrancy.ts"],
        include: ["src/**/*.ts"],
        reportsDirectory: "./coverage/browser",
      },
    },
    plugins: [proposalDecorators()],
  }),
);
