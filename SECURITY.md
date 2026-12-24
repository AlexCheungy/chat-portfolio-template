# Security Policy

## Supported versions

This is a template without versioned releases. Security fixes go to the latest `main` only.
If you built a site from an older copy, compare it with `main` and apply the fixes yourself.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub:
[Report a vulnerability](https://github.com/AlexCheungy/chat-portfolio-template/security/advisories/new).

Include what is affected, the steps to reproduce it and the impact you expect. Leave out real
secrets and other people's personal data.

This project is maintained by one person in their spare time, so replies are best effort.

## Before you deploy your own copy

- Replace the Turnstile test site key and test secret. They always pass and block no bots.
- Set production secrets with `npx wrangler secret put`. Never commit `.dev.vars`.
- Never set `ADMIN_DEV_EMAIL` in production.
