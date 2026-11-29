import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Vite resolves the "@/*" paths from tsconfig.json natively.
    tsconfigPaths: true,
    alias: {
      // `server-only` throws outside React Server Components; tests run lib code directly.
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    passWithNoTests: true,
    // Four files start an in-process Postgres (PGlite, WASM). Compiling it in many
    // workers at once exhausted the Windows commit limit (V8 "Fatal process out of
    // memory: Zone", exit 0x80000003). Each file shares one instance (closed in
    // setupFiles) and at most 2 workers run at a time.
    setupFiles: ["tests/setup/pglite-cleanup.ts"],
    maxWorkers: 2,
  },
});
