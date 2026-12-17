import { mergeConfig, defineConfig } from "vite-plus";

import { nodeTestConfig } from "../../../.config/vite.pkg.configs.ts";
import proposalDecorators from "./_proposal-decorators.js";

export default defineConfig(
  mergeConfig(nodeTestConfig(import.meta.dirname), {
    test: {
      include: ["benchmarks/**/*.bench.ts"],
      benchmark: {
        include: ["benchmarks/**/*.bench.ts"],
      },
      reporters: ["default", "json"],
      outputFile: {
        json: "./benchmarks/results.json",
      },
    },
    plugins: [proposalDecorators()],
  }),
);
