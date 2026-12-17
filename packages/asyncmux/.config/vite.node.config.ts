import { mergeConfig, defineConfig } from "vite-plus";

import { nodeTestConfig } from "../../../.config/vite.pkg.configs.ts";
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
    },
    plugins: [proposalDecorators()],
  }),
);
