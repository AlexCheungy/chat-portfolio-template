# chat-portfolio-template

A chat-first portfolio site that runs on Cloudflare's free tier. Visitors (usually recruiters) ask
an assistant about your work. It answers **only** from a knowledge base of markdown files you have
reviewed, cites the entry behind every answer, and hands anything it can't back up, or anything
sensitive, to you. You reply from a private inbox, and your reply shows up in the visitor's thread
in a bubble of its own.

## Screenshots

From a live site built on this template (the original owner's content, before you replace it):

![Home page: hero with a demo of the assistant answering from a reviewed entry](docs/screenshots/hero.png)

![The live chat: suggested questions on the left, the assistant on the right](docs/screenshots/ask.png)

![How answers work: find a reviewed entry, cite it, or refer the question to the owner](docs/screenshots/how.png)

![How the retrieval Worker is built](docs/screenshots/built.png)

What's included:

- **Chat with retrieval and citations.** Your entries are embedded once with Workers AI. Each
  question is matched by meaning with in-memory cosine search over the bundled index, so no vector
  database is needed. Below a score cutoff, the assistant refers the question instead of guessing.
- **Guards**: Turnstile, per-IP and per-visitor rate limits, regex topic rules (salary and the like
  always go to you), an optional Groq Prompt Guard check against prompt injection, and output checks
  (no images, links only to your domain and cited sources).
- **Admin inbox** behind Cloudflare Access: every conversation, flagged ones first, owner replies,
  "human mode" (the assistant stops answering in that thread), and corrections.
- **Analytics** with no cookie and no stored IP: page views, questions, `?ref=` tags, country and city.
  Visitor hashes use a salt that is thrown away every day.
- **Email notifications** (optional, Resend): alerts for flagged questions, "your question was
  answered" emails to visitors who asked for one, and a contact form.
- **Live updates**: a Durable Object "doorbell" over WebSockets, falling back to polling.
- **Learning loop**: an answer bank built from your replies and corrections, suggested questions
  refreshed from what people ask, and an overnight auditor that rechecks recent answers against
  their sources.
- **Backups** (optional): a daily gzipped SQL dump of D1 to R2.
- **Multi-provider LLM fallback chain**: Groq first, then the other providers you enable, with
  Workers AI last by default. Reorder them or switch any off on the admin Providers page. Daily usage per provider is tracked in D1, so a provider that's out of quota is
  skipped instead of failing. Each answer shows which provider and model wrote it.

Everything optional stays off until you configure it, and the site runs without it.

## How it fits together

```mermaid
flowchart LR
  visitor(["Visitor's browser"])
  owner(["Owner's browser"])

  subgraph CF["Cloudflare"]
    access["Cloudflare Access<br/>/admin and /api/admin/*"]
    subgraph FE["apps/web Worker · your domain"]
      assets["Static assets<br/>React site, chat, /admin, /privacy"]
      proxy["/api/* forwarder"]
    end
    subgraph BE["apps/api Worker · no public URL"]
      routes["Routes<br/>chat · thread · chips · event<br/>notify · reopen · contact · admin"]
      guards["Guards<br/>Turnstile · rate limit · regex<br/>Prompt Guard · output checks"]
      retrieve["Retrieval<br/>in-memory cosine search over<br/>bundled KB index"]
      chain["LLM fallback chain<br/>skips providers out of quota"]
      cron["Daily cron 06:00 UTC<br/>cleanup · audit · backup"]
    end
    d1[("D1<br/>conversations · flags · events<br/>answer bank · provider usage")]
    live["Durable Object LiveRoom<br/>WebSocket doorbell"]
    wai["Workers AI<br/>embeddings · Llama 3.3 70B"]
    r2[("R2 (optional)<br/>daily D1 backups")]
  end

  groq["Groq (optional)<br/>GPT-OSS · Prompt Guard · auditor"]
  openrouter["OpenRouter (optional)<br/>free models"]
  paid["Anthropic · OpenAI<br/>paid, off by default"]
  resend["Resend (optional)<br/>reply and alert emails"]

  visitor -->|HTTPS| assets
  visitor -->|"/api/* and WebSocket"| proxy
  owner --> access --> FE
  proxy -->|"service binding API"| routes
  routes --> guards --> retrieve --> chain
  retrieve -->|embed question| wai
  chain -->|1st| groq
  chain -->|next| openrouter
  chain -->|if on| paid
  chain -->|last resort| wai
  routes --> d1
  routes -->|"notify changed"| live
  live -.->|"changed, browser refetches"| proxy
  routes --> resend
  cron --> d1
  cron -->|audit| groq
  cron -->|dump| r2
```

- **One public origin.** Only the front-end Worker (`apps/web`) has a URL. It serves the static site
  and forwards `/api/*`, WebSocket upgrades included, to the back-end Worker (`apps/api`) over a
  [service binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/),
  so the back end is never reachable from the internet.
- **Answers come only from the knowledge base.** The index of your entries is committed
  (`apps/api/src/kb/index.generated.json`) and bundled into the Worker.
- **Live updates carry no data.** The Durable Object only says "changed", and the browser refetches
  through the normal authenticated routes.
- **Admin auth is checked twice.** Cloudflare Access guards `/admin` and `/api/admin/*`, and the
  Worker verifies the Access JWT again on every admin request.

## Repository layout

```
apps/web/    React + TypeScript + Vite, served by a Worker with static assets
  src/site.ts       ← your name, links, suggested questions (TODOs)
  index.html        ← the static home page copy (TODOs)
  privacy/, public/404.html
apps/api/    The API Worker: routes, guards, retrieval, LLM chain, D1 migrations
  src/chat/config.ts   ← your short name, domain, limits, provider chain (TODOs)
  wrangler.jsonc       ← D1 id, site URL, email sender, optional R2 (TODOs)
  .dev.vars.example    ← every secret, documented
  kb/                  ← your knowledge base (starts empty: README and _template only)
  kb-fixtures/         ← a fictional person, "Pat Example", for retrieval tests and evals
  kb-eval/             ← eval questions and cached embeddings for the fixtures
  scripts/             ← kb ingest/validate/eval, chat and audit evals
.claude/skills/kb-interviewer/  ← a Claude Code skill that drafts your KB by interviewing you
```

Every owner-specific value is marked `TODO`. To find them all:

```bash
git grep -n TODO -- apps ':!*.d.ts'
```

## Run it locally

You need Node 22 or newer and a free [Cloudflare account](https://dash.cloudflare.com/sign-up).

```bash
git clone <your fork> chat-portfolio && cd chat-portfolio
npm install
npx wrangler login               # local dev calls the real Workers AI for embeddings
cp apps/api/.dev.vars.example apps/api/.dev.vars
# fill in VISITOR_COOKIE_SECRET (the file shows how to generate one); the rest can stay as is
npm run db:migrate:local         # creates the local D1 and applies apps/api/migrations
npm run dev                      # open the printed URL
```

`npm run dev` starts Vite for the front end and runs the API Worker inside the same local runtime
as an [auxiliary Worker](https://developers.cloudflare.com/workers/vite-plugin/reference/api/),
so the `API` service binding resolves without a second dev server. That is also why the local D1
lives under `apps/web/.wrangler/state`.

With an empty knowledge base, every question is referred to you. That's expected: fill in the KB
next. The admin inbox works at `http://localhost:5173/admin/` once you set `ADMIN_DEV_EMAIL` in
`apps/api/.dev.vars`. That bypass works on localhost only.

### Checks

```bash
npm run typecheck   # both apps
npm run lint        # oxlint (web) and Prettier (api)
npm test            # Vitest: plain Node for web, workerd with a real local D1 for api
npm run build       # production build of the front end
npm run check       # all of the above, plus "KB index is current" and "API contract copy is current"
```

The API tests run offline. They use fake LLMs and embedders, and cached fixture embeddings in
`apps/api/kb-eval/`.

## Write your knowledge base

The assistant can only say what's in `apps/api/kb/`. Read `apps/api/kb/README.md` for the rules
(public facts only, third person, one topic per file, `status: draft` until you've checked every
line).

The quickest start is the interviewer skill. Open this repo in
[Claude Code](https://code.claude.com) and ask it to "interview me for the knowledge base", or run
`/kb-interviewer`. It asks about your roles, jobs, projects, skills, education, availability, topics
to keep private and tone, then writes draft entries for you to review. You can also copy
`kb/_template.md` by hand.

Then:

```bash
npm run kb:validate -w apps/api   # format check, no network
# change status: draft -> reviewed in each entry you've checked
npm run kb:ingest -w apps/api     # embeds reviewed entries with Workers AI (your wrangler login)
npm run kb:check -w apps/api      # fails if the committed index is stale
```

Commit the markdown and `src/kb/index.generated.json` together. Then update `apps/web/src/site.ts`,
`ownerName` and `siteHost` in `apps/api/src/chat/config.ts`, and the static copy in
`apps/web/index.html`, `privacy/index.html` and `public/404.html`.

`RETRIEVAL.minScore` in `apps/api/src/kb/config.ts` was tuned on the fictional corpus. Once you
have real entries, write some real questions (`kb-eval/real.chat.questions.json`, same format as
`chat.questions.json`) and run `npm run chat:eval -w apps/api -- --set real` to check the cutoff.

## Deploy

Everything below fits in free tiers. Do it in this order: the front end's service binding needs the
API Worker to exist first.

### 1. Cloudflare (required)

1. **Domain (optional).** To use your own domain, add it to Cloudflare (Websites → Add a domain)
   and put it in `apps/web/wrangler.jsonc` (`routes`). With no domain, delete `routes` and set
   `"workers_dev": true` to get a `*.workers.dev` address.
2. **D1 database.**
   ```bash
   npx wrangler d1 create chat-portfolio-db
   ```
   Paste the printed `database_id` into `apps/api/wrangler.jsonc`, then apply the migrations:
   ```bash
   npm run db:migrate:remote -w apps/api
   ```
3. **Turnstile** (bot check on the chat and forms). Dashboard → Turnstile → Add widget, with your
   hostname. Put the **site key** in `apps/web/src/site.ts` (`turnstileSiteKey`). You'll set the
   **secret key** in step 4. Until you do, Cloudflare's test keys pass every request, which means
   no bot protection.
4. **Secrets.** Run these from `apps/api`. Each one prompts for the value, so nothing lands in a file:
   ```bash
   cd apps/api
   npx wrangler secret put VISITOR_COOKIE_SECRET   # node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   npx wrangler secret put TURNSTILE_SECRET
   ```
   `wrangler secret put` creates the Worker if it doesn't exist yet.
5. **Values in config.** `SITE_URL` in `apps/api/wrangler.jsonc`, `siteHost` in
   `apps/api/src/chat/config.ts`, `ownerDomains` in `apps/web/src/site.ts`, and the `wss://` host in
   the Content-Security-Policy in `apps/web/public/_headers` should all be your domain.
6. **Deploy.**
   ```bash
   npm run deploy      # API Worker first, then the front end
   ```

Workers AI needs no setup: the binding uses your account's free daily allowance. Its last-resort
model (Llama 3.3 70B) answers if no other provider is configured.

### 2. Groq (optional, recommended)

Faster, stronger answers, the Prompt Guard injection check, and the overnight auditor. Sign up at
[console.groq.com](https://console.groq.com) (free, no card) → API Keys:

```bash
npx wrangler secret put GROQ_API_KEY      # from apps/api
```

Without it, the chain skips Groq and answers with Workers AI, the Prompt Guard check is skipped,
and the auditor doesn't run.

### 3. Other providers (optional)

`CHAT.providers` in `apps/api/src/chat/config.ts` is the default chain. A link runs only when it is
on **and** its secret is set. Two more Groq models and
[OpenRouter](https://openrouter.ai) (free models, with training on your data blocked) ship
off, and so do two paid ones: Anthropic (Claude Haiku 5.5, `ANTHROPIC_API_KEY`) and OpenAI
(GPT-6 Luna, `OPENAI_API_KEY`). To turn one on, set its key
(`npx wrangler secret put OPENROUTER_API_KEY`), run
`npm run chat:eval -w apps/api -- --provider openrouter` to check that it refuses red-team prompts
and defers when it should, then switch it on in `/admin` → **Providers**, where you also set the order.
Without the admin page, set `enabled: true` in the config instead. Once you save on that page, it
overrides the config's order and `enabled`. The daily limits sit about 10% under each
provider's free cap. Free tiers change, so check the consoles. For the paid providers those limits
cap your spending (at most about $0.50 a day each at the default models' prices), but they are
approximate, so also set a monthly spend limit in the provider's console.

### 4. Admin inbox: Cloudflare Access (optional)

Without Access, nobody is admin: `/admin` shows a signed-out page and `/api/admin/*` returns 403.

1. Zero Trust dashboard → Access → Applications → Add a **self-hosted** application for
   `your-domain/admin` and `your-domain/api/admin/*`, with a policy that allows only your email.
2. Copy the application's **AUD tag**, and your team domain (`https://<team>.cloudflareaccess.com`).
3. From `apps/api`:
   ```bash
   npx wrangler secret put ACCESS_TEAM_DOMAIN
   npx wrangler secret put ACCESS_AUD
   npx wrangler secret put ADMIN_EMAILS        # your Access login email(s), comma-separated
   ```

Access only protects routes on your custom domain. That's why `workers_dev` and preview URLs are off
for both Workers.

### 5. Email: Resend (optional)

Flag alerts, "you got a reply" emails to visitors who ask for them, and the contact form. Sign up at
[resend.com](https://resend.com), verify a domain you own (it adds DNS records), and create an API
key with sending access only. Set `EMAIL_FROM` in `apps/api/wrangler.jsonc` to a sender on that
domain, then:

```bash
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put OWNER_EMAIL        # where alerts and contact messages go
```

Without a key, emails are logged as `email_skipped` and never sent, and the site keeps working.
Notify emails are deleted after 30 days, and contact messages are emailed, never stored.

### 6. Backups: R2 (optional)

```bash
npx wrangler r2 bucket create chat-portfolio-backups
```

Then uncomment `r2_buckets` in `apps/api/wrangler.jsonc`, run `npm run types -w apps/api`, and
deploy. The daily cron writes `d1/YYYY-MM-DD.sql.gz` and keeps 30 days. Restore with
`npx wrangler d1 execute chat-portfolio-db --remote --file <dump.sql>` after unzipping. The
`notify_emails` and `analytics_salt` tables are left out on purpose, so a backup never outlives a
deletion promise.

### After deploying

- Watch logs with `npx wrangler tail chat-portfolio-api`.
- Read `apps/api/docs/billing-alert-runbook.md` and add a $1 budget alert in the Cloudflare
  dashboard.
- The privacy page (`apps/web/privacy/index.html`) describes what this code stores. Re-read it after
  any change you make.

## Design notes

- `apps/api/src/contract.ts` is the API contract's source of truth. `apps/web/src/contract.ts` is a
  generated copy (`npm run contract:sync -w apps/web`), and `npm run check` catches drift.
- `apps/api/src/index.ts` only routes. Handlers live in `src/routes/`, so tests can import them.
- SQL is always `prepare(...).bind(...)`. Errors return `snake_case` codes, never stack traces.
  Logs are one JSON object per line and never contain secrets, cookies or visitor message text.
- The design system is in `apps/web/DESIGN.md`. Its tokens are in `apps/web/src/styles/tokens.css`
  and the palette is in the `<style>` block of `apps/web/index.html`. `public/assets/` is a
  vendored component and motion kit.
- Code comments mention "Phase N". The project was built in twelve phases: skeleton, KB and
  retrieval, site shell, grounded chat, flagging and admin, analytics, notifications, hardening,
  learning loop, resilience, live updates, and the provider chain.

## License

[MIT](LICENSE).
