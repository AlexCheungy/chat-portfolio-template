# Knowledge base

The public facts the chat assistant is allowed to use. If it isn't written here, the assistant can't say it, and that is the point: nothing outside these files can end up in an answer.

## Rules

- **Public only.** Write only what you'd be comfortable seeing quoted on a screenshot. Never put private notes, addresses, phone numbers, salary figures, or opinions of past employers here. (Those topics are also blocked in the chat itself, in Phase 4.)
- **One topic per file**, named after its `id`: `kb/acme-job.md` has `id: acme-job`. Use `##` headings to split a file into pieces; each piece becomes one search result, so keep them short (aim for under 1,200 characters).
- **Third person, plain facts.** The assistant speaks about you ("Pat built…"), not as you. Numbers, dates and names beat adjectives.
- **Say when it was true.** `work` and `status` entries need `as_of`. Update them when things change.
- **`status: draft` vs `reviewed`.** Only `reviewed` entries are ingested. Anything drafted for you (for example from a pasted resume) stays `draft` until you have read every line and fixed what's wrong.
- **`source`** records where each fact came from, so a wrong answer can be traced back.

## Workflow

```bash
npm run kb:validate   # check every entry (no network)
npm run kb:ingest     # embed reviewed entries -> src/kb/index.generated.json (uses wrangler login)
npm run kb:check      # fail if the committed index doesn't match the entries (no network)
```

Commit the markdown and the regenerated index together. Start from `_template.md`, or run the
`kb-interviewer` skill in Claude Code (`.claude/skills/kb-interviewer/` at the repo root): it asks
about your roles, projects and skills and writes `status: draft` entries here for you to review.

Until you ingest your own entries, `src/kb/index.generated.json` is empty and the assistant refers
every question to you.

The fictional corpus in `../kb-fixtures/` is only for testing retrieval and is never ingested here.
