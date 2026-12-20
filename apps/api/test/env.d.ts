import type { D1Migration } from "@cloudflare/vitest-plugin";

// Test-only binding added in vitest.config.mts. wrangler's generated `Env` comes from the
// global `Cloudflare.Env` interface, which is what `env` from "cloudflare:workers" is typed as.
declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      BACKUPS: R2Bucket; // r2Buckets in vitest.config.mts; optional in production
    }
  }
}
