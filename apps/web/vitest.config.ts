import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so unit tests run in plain Node and don't load the Cloudflare plugin.
export default defineConfig({
  test: { include: ["worker/**/*.test.ts", "src/**/*.test.ts"], environment: "node" },
});
