import { defineConfig } from "eslint/config";
import sonarjs from "eslint-plugin-sonarjs";
import base from "./eslint.config.mjs";

export default defineConfig([
  ...base,
  sonarjs.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}"],
    rules: {
      "sonarjs/cognitive-complexity": ["warn", 15],
      complexity: ["warn", 12],
      "max-lines-per-function": ["warn", { max: 100, skipBlankLines: true, skipComments: true }],
      "max-lines": ["warn", { max: 400, skipBlankLines: true, skipComments: true }],
    },
  },
]);
