import { configDefaults, defineConfig } from "vitest/config";

// Worker test runs from the repository root (`pnpm cloudflare:test` and the D1/PostgreSQL parity tests) pass this
// file with --config. Its name keeps Vitest from discovering it for the workspace packages' own runs.
export default defineConfig({
  test: {
    // Each test worker also starts its own workerd processes; more of them at once push D1 tests past their timeouts.
    maxWorkers: 3,
    setupFiles: ["apps/cloudflare/tests/fixtures/device-clock-setup.ts"],
    // Agent worktrees under .claude/ and release worktrees under .local-ai/ hold copies of the same test paths.
    exclude: [...configDefaults.exclude, ".claude/**", ".local-ai/**"],
  },
});
