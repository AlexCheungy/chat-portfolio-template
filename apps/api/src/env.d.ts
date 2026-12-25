// Secrets live in `.dev.vars` locally and `wrangler secret put` in production, so `wrangler types`
// only sees them when `.dev.vars` has them. Declaring them here keeps the types right either way,
// for both the global `Env` and `Cloudflare.Env` (what `env` from "cloudflare:workers" uses).
declare global {
  interface AppSecrets {
    VISITOR_COOKIE_SECRET: string;
    GROQ_API_KEY: string;
    OPENROUTER_API_KEY?: string; // optional chain links; see CHAT.providers
    ANTHROPIC_API_KEY?: string;
    OPENAI_API_KEY?: string;
    TURNSTILE_SECRET: string;
    // Cloudflare Access (admin). Empty values mean nobody is admin; see src/lib/access.ts.
    ACCESS_TEAM_DOMAIN: string;
    ACCESS_AUD: string;
    ADMIN_EMAILS: string;
    /** Local `.dev.vars` only: lets the admin page work on localhost without Access. */
    ADMIN_DEV_EMAIL?: string;
    RESEND_API_KEY: string; // empty: emails are logged as skipped, never sent
    OWNER_EMAIL: string; // where flag alerts and contact messages go
    // Optional R2 bucket for daily D1 dumps. Uncomment `r2_buckets` in wrangler.jsonc to turn it on.
    BACKUPS?: R2Bucket;
  }
  interface Env extends AppSecrets {}
  namespace Cloudflare {
    interface Env extends AppSecrets {}
  }
}

export {};
