import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next.js preserves JSX; component tests need an executable JSX transform.
  oxc: { jsx: { runtime: "automatic" } },
  // jsdom page tests are CPU-bound: one worker per core on a large machine slows them past their timeouts.
  test: { maxWorkers: 3, testTimeout: 15_000 },
});
