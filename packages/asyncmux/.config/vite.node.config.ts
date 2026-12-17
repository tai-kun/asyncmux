import { mergeConfig, defineConfig } from "vite-plus";

import { nodeTestConfig } from "../../../.config/vite.pkg.configs.ts";
import isDebugMode from "./_is-debug-mode.js";
import proposalDecorators from "./_proposal-decorators.js";

export default defineConfig(
  mergeConfig(nodeTestConfig(import.meta.dirname), {
    test: {
      exclude: ["tests/**/*.client.test.ts"],
      include: ["tests/**/*.test.ts"],
      coverage: {
        exclude: ["src/index.ts"],
        include: ["src/**/*.ts"],
        reportsDirectory: "./coverage/node",
      },
      setupFiles: [".config/_debugging.ts"],
    },
    define: {
      __DEBUG__: `${isDebugMode}`,
      __CLIENT__: "false",
      __SERVER__: "true",
    },
    plugins: [proposalDecorators()],
  }),
);
