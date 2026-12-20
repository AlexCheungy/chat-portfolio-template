# Runbook: Cloudflare billing alert

Set this up once after your first deploy.

## Alert setup

The Cloudflare policy "Default budget alert (auto-created)" emails the owner when total account spend reaches **$1, $10, $20, $50 and $100**. Add a $1 level by hand: it is the one that catches problems early.

When an alert arrives, the goal is to find what's charging and stop it before the next level. At this project's size a real charge should never happen, so the alert most likely means one of three things: a plan changed, something is looping, or someone is abusing an endpoint.

## 1. Find the source (5 minutes)

- Cloudflare dashboard → **Manage Account → Billing → Billable Usage**. It breaks spend down by product: R2, Workers, Workers AI, Durable Objects, D1.
- Check **Workers & Pages → Plans** as well. If the account is now on Workers Paid ($5/month), that alone crosses $1, and the alert is just the plan fee. No action needed unless the upgrade was a mistake.

## 2. Act on whichever product it is

| Product charging                                                                | Likely cause                                                         | What to do                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R2 storage**                                                                  | old dumps not being deleted, or something else writing to the bucket | Check bucket `chat-portfolio-backups`: it should hold about 30 small `d1/*.sql.gz` files. If there are more, the cleanup cron is broken (`src/backup/export.ts`). Delete the extras; the 35-day lifecycle rule `expire-old-backups` is the backstop. |
| **R2 operations**                                                               | a public URL got turned on, or a cron is looping                     | Check that the bucket's public access (`r2.dev`) is still **off** and it has no custom domain. Check the be Worker logs for repeated `backup_written` lines.                                                                                         |
| **Workers / Workers AI / Durable Objects / D1** (only possible on Workers Paid) | bot traffic, a client reconnect loop, or a cron loop                 | Workers → `chat-portfolio-api` → **Logs**: look for one IP or one route dominating. For Durable Objects (`LiveRoom`), check Metrics for a flood of WebSocket connections (a client reconnect bug in `apps/web/src/live.ts`).                         |

## 3. Stop the bleeding while you investigate

- **Something is abusing an endpoint**: add a WAF rate-limiting or block rule on the `example.com` zone (free), or lower the `IP_LIMITER` limit in `apps/api/wrangler.jsonc` and deploy.
- **The cost is R2**: temporarily remove the `r2_buckets` binding and the backup call, then deploy. D1's 7-day Time Travel still covers you in the meantime.
- **The cost comes from being on Workers Paid**: downgrading back to Free restores the hard caps, so the site fails at its limits instead of charging.
- **Last resort**: undo the latest deploy in the dashboard (Workers → Deployments → Rollback). Taking the site down entirely is rarely needed.

## 4. Afterwards

- Fix the root cause in code, then deploy.
- If you're on Workers Paid on purpose, add per-product **Usage Based Billing** notifications (Dashboard → Notifications) so you hear about a specific product before the account total grows.

## Notes

- The $10, $20, $50 and $100 alerts are later warnings of the same thing. If the $10 email comes soon after the $1 one, the charge is growing fast, so go straight to step 3.
- Cloudflare has no hard spending cap, so the alerts only tell you; acting on them is what actually stops the charges.
- Other services: Resend's free plan has hard caps and can't bill. Groq's free plan can't bill either; if a card is ever added there, set a spend limit in the Groq console's billing settings. The `example.com` domain renews once a year through Cloudflare Registrar.
