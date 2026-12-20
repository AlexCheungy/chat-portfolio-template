import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        // Tests stay offline: no remote session for the `ai` binding (tests inject a fake embedQuery).
        remoteBindings: false,
        miniflare: {
          // Backups are optional in wrangler.jsonc; tests always get a local bucket.
          r2Buckets: { BACKUPS: "test-backups" },
          bindings: {
            // Test-only binding so a setup file can apply the migrations to the test D1.
            TEST_MIGRATIONS: migrations,
            VISITOR_COOKIE_SECRET: "test-cookie-secret-not-used-anywhere-else",
            GROQ_API_KEY: "test-unused",
            // Cloudflare's always-fail test secret: tests inject verifyTurnstile instead.
            TURNSTILE_SECRET: "2x0000000000000000000000000000000AA",
            // Access config for the real-verifier tests.
            ACCESS_TEAM_DOMAIN: "https://test.cloudflareaccess.com",
            ACCESS_AUD: "test-aud",
            ADMIN_EMAILS: "owner@example.com",
            // Empty so a local `.dev.vars` value never turns the dev bypass on in tests.
            ADMIN_DEV_EMAIL: "",
            // Empty: the real mailer never sends from tests (mailer tests pass their own key + fake fetch).
            RESEND_API_KEY: "",
            OWNER_EMAIL: "owner@example.com",
          },
        },
      };
    }),
  ],
  test: { setupFiles: ["./test/apply-migrations.ts"] },
});
