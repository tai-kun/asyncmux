// Vite 8 が使用する Oxc が Stage 3 デコレーターをサポートするまでの一時的な処置です。
// https://github.com/vitejs/vite/discussions/21891
import babel, { defineRolldownBabelPreset } from "@rolldown/plugin-babel";
import type { PluginOption } from "vite-plus";

interface DecoratorPresetOptions {
  version: "2023-11";
}

function decoratorPreset(options: DecoratorPresetOptions) {
  return defineRolldownBabelPreset({
    preset: () => ({
      plugins: [["@babel/plugin-proposal-decorators", options]],
    }),
    rolldown: {
      filter: { code: "@" },
    },
  });
}

export default function proposalDecorators(): PluginOption {
  return babel({
    presets: [decoratorPreset({ version: "2023-11" })],
  });
}
