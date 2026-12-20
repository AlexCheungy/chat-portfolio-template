---
name: Chat Portfolio
description: A one-page portfolio for an AI and LLM engineer whose product is a live assistant that answers from reviewed entries and refers the rest to the owner.
colors:
  ground: "#0d060b"
  surface: "#1b0e17"
  ink: "#ffffff"
  muted: "#9a8f97"
  accent: "#ff488b"
  accent-ink: "#0d060b"
typography:
  display:
    fontFamily: "Host Grotesk, system-ui, sans-serif"
    fontWeight: 500
    letterSpacing: "-0.035em"
  body:
    fontFamily: "Host Grotesk, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  call-number:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontWeight: 500
rounded:
  system: "data-radius=soft (system.css: 8 / 12 / 20)"
---

# Design System: Chat Portfolio

Built with the taste skill (tasteskill 2.5.1). The page system is the kit in `public/assets/`
(`system.css`, `system.js`, `layout/`, `motion/`, `ui/`, `diagrams/`, `moments/`); never edit those files.
Page CSS lives in `src/styles/page.css` and only styles what sits inside a visual.

## The deal (never re-pick by taste; deal again with the skill's scripts)
- Kind: software (the live assistant is the product shown). Hero `centred`, nav `nav-mega`, close removed,
  footer `footer-dark`, rhythm `surface-pairs`, buttons `solid`, mark `wordmark`.
- Palette `plum-black-pink`: near-black plum ground, pink accent. Type `host`: Host Grotesk with JetBrains Mono.
- Effect: `painterly-landscape` in the hero window. Moment: `line-carries-colour` on `#how`.

## Page structure (`index.html`, static; one section per screen)
1. Hero: name and role as the h1, a drawn assistant window answering the one reviewed question.
2. `#ask`: the live assistant. React mounts only here (`src/main.tsx` -> `ChatApp`), list pane plus thread.
3. `#how` (surface ground): the three paths as step cards.
4. `#built` (surface ground): how the retrieval Worker is built. A free-layout diagram whose two pulses
   tell the flow: a match ends as a cited answer; no match becomes a referral, then a reply.
5. `footer.closing` (dark): the links only, at their own height (the close was removed as redundant).

Common questions (reply time, saved conversations, the resume) live in the assistant's suggested
questions (`src/site.ts`), not in an FAQ section. The email question is answered on the referral slip.
The nav is plain tabs (no mega panel).

## Rules
- Pink marks a source or a human: citations (mono call numbers), referral tabs, the owner's replies, the one
  primary action. Its label is the near-black ink (`--p-accent-ink`).
- Body text is the ink at 7:1; the muted grey only for labels and meta.
- One primary and one secondary button style page-wide (the kit's `.btn`); chips and the composer use them.
- The chat keeps its own tokens in `src/styles/tokens.css`, aliased onto the palette above.
- The main action reads "Ask a question" in the nav and the hero, and nowhere else as a button.
- Sample answers stay labelled as samples while the client is mocked (`isMock`).
- No Claude or Anthropic branding.
