import { defineConfig } from "vite-plus";

import proposalDecorators from "./_proposal-decorators.js";

export default defineConfig({
  oxc: { target: "es2020" },
  test: {
    benchmark: {
      include: ["benchmarks/**/*.bench.ts"],
    },
    reporters: ["default", "json"],
    outputFile: {
      json: "./benchmarks/results.json",
    },
  },
  plugins: [proposalDecorators()],
});
