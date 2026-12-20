# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: tech recruiters and hiring managers screening the owner for AI / LLM engineering roles. They arrive from a link on a resume, an application or LinkedIn, with a few minutes and a specific question the resume leaves open ("has this person shipped LLM features?"). They decide whether to schedule an interview.

Secondary: engineering leads and developers who read the public repo to judge the engineering behind the site. The owner is a third audience, as admin: reviews chats, answers flagged questions, reads analytics.

Not the audience: people wanting a free general chatbot, people trying to break the bot, people digging for personal details.

## Product Purpose

A chat-first portfolio. An assistant answers questions about the owner's work using only a public, owner-reviewed knowledge base, cites its sources, and refuses to guess. When it has no match, or the topic is sensitive, it says so, flags the chat, and the owner replies in the same thread in a visibly different bubble.

Success: a recruiter gets a trustworthy answer in under a minute and remembers the site as the reason they reached out. Targets: at least 30% of visitors ask a question, and at least one recruiter or interview conversation mentions the site within 3 months of launch (both drafts, to confirm).

The site is also working proof of the owner's LLM and agentic engineering skills; the engineering is part of what is being shown.

## Positioning

Portfolio chatbots are common. This one has a human in the loop: uncertain or sensitive questions are handed to the owner, who replies in the visitor's thread, and the visitor can be emailed when that happens. No portfolio bot found in research does this. The assistant is explicitly an assistant (third person, "Pat built..."), never the owner, so the owner's own replies stand out as the real thing.

## Operating Context

Visitors are mostly on desktop at work, often between other candidates, and some on phones from a LinkedIn link. They typically never return unless a reply is promised. The persistent top bar keeps Portfolio, Resume (PDF) and Contact one click away for visitors who skip the chat. Per-application tagged links (`?ref=<company>`) tell the owner whether a given resume was opened.

## Capabilities and Constraints

- Chat with streaming answers, source chips, suggested questions, and a notice that conversations are saved and read by the owner.
- Flagged questions: the assistant defers, the owner replies in-thread; the visitor can optionally leave an email (deleted after 30 days) to be told when the owner replies. Promised reply time: usually within 2 days.
- Always-defer topics: salary, availability and start date, reasons for leaving jobs, opinions of past employers, other people, and all sensitive personal topics. Work authorization is answerable if the owner writes an entry for it.
- Rendering is plain text or sanitized markdown: no images in bot output, links only to the owner's domains and to sources of reviewed knowledge base entries.
- Admin side behind Cloudflare Access: inbox of all chats, flagged ones highlighted, owner replies in a distinct bubble color.
- Runs entirely on free tiers (Cloudflare Workers, D1, Workers AI, Groq). The LLM tier limits mean chat can degrade to "leave a question" mode, so Portfolio, Resume and Contact must never depend on the LLM.
- Stack is fixed by the existing repo: React, TypeScript and Vite in `chat-portfolio-web`, served by a Cloudflare Worker that forwards `/api/*` to the back end.

## Brand Commitments

The site is branded with the owner's own name. It has its own look and logo, and must not copy Claude's or Anthropic's name, colors, logo or styling; the chat interface follows common chat conventions only. The assistant's voice is third person, plain and factual, with numbers, dates and names over adjectives.

## Evidence on Hand

- Whatever the owner writes into `apps/api/kb/` (start with the `kb-interviewer` skill) and an optional resume PDF at `apps/web/public/resume.pdf`.
- Nothing may be invented: no case studies, testimonials or metrics that the owner has not supplied.

## Product Principles

1. Accuracy over fluency: the assistant says what is written and nothing else. "I don't have that, I'll check with the owner" beats a plausible guess.
2. Honest about what is a bot and what is the owner. The owner's replies are always visibly the owner's.
3. Respect a recruiter's few minutes: the resume, portfolio and contact path never require chatting, and the first answer arrives fast.
4. The engineering is part of the pitch: safe defaults, traceable answers and a working handoff should be visible, not hidden.
5. Free-tier limits degrade gracefully into leaving a question, never into a broken page.

## Accessibility & Inclusion

No product-specific requirement was stated. Baseline: keyboard-operable chat, a visible focus state, text contrast that holds up for a visitor reading quickly on a bright office screen, and reduced-motion respect for streaming and typing indicators. The owner's bubble must be distinguishable by more than color alone.
