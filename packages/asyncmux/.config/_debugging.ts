import { configureSync, getConsoleSink } from "@logtape/logtape";

import pkg from "../package.json" with { type: "json" };

if (__DEBUG__) {
  configureSync({
    sinks: {
      console: getConsoleSink(),
    },
    loggers: [
      {
        sinks: ["console"],
        category: pkg.name,
        lowestLevel: "trace",
      },
    ],
  });
}
