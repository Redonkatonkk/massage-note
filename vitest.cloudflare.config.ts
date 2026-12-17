import { configDefaults, defineConfig } from "vitest/config";

// Worker test runs from the repository root (`pnpm cloudflare:test` and the D1/PostgreSQL parity tests) pass this
// file with --config. Its name keeps Vitest from discovering it for the workspace packages' own runs.
export default defineConfig({
  test: {
    setupFiles: ["apps/cloudflare/tests/fixtures/device-clock-setup.ts"],
    // Agent worktrees under .claude/ hold copies of the same test paths.
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
});
