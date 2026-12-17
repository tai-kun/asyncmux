import { mergeConfig, defineConfig } from "vite-plus";

import { browserTestConfig } from "../../../.config/vite.pkg.configs.ts";
import isDebugMode from "./_is-debug-mode.js";
import proposalDecorators from "./_proposal-decorators.js";

export default defineConfig(
  mergeConfig(browserTestConfig(import.meta.dirname), {
    test: {
      exclude: ["tests/**/*.server.test.ts"],
      include: ["tests/**/*.test.ts"],
      coverage: {
        exclude: ["src/index.ts"],
        include: ["src/**/*.ts"],
        reportsDirectory: "./coverage/browser",
      },
      setupFiles: [".config/_debugging.ts"],
    },
    define: {
      __DEBUG__: `${isDebugMode}`,
      __CLIENT__: "true",
      __SERVER__: "false",
    },
    plugins: [proposalDecorators()],
  }),
);
