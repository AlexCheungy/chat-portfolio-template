// Owner-supplied content for the React parts of the site. Every TODO is yours to fill in.
// The static pages (index.html, privacy/index.html, public/404.html) carry their own copy; see the
// TODO at the top of index.html. The back end's name and domain live in apps/api/src/chat/config.ts.
export const site = {
  // TODO: your full name, the short name visitors read in the chat ("Reply from Pat"), and your role.
  name: "Pat Example",
  ownerName: "Pat",
  role: "Software engineer",
  // TODO: your public contact links, or null to hide each one.
  email: "you@example.com" as string | null,
  linkedin: "https://www.linkedin.com/in/your-handle/" as string | null,
  github: "https://github.com/your-handle" as string | null,
  // TODO: put a resume at public/resume.pdf and set "/resume.pdf". null hides the Resume link.
  resumePath: null as string | null,
  showRepoLinks: false,
  // TODO: hosts the assistant may link to (exact or subdomain). Use your domain.
  ownerDomains: ["example.com"],
  replyWithinDays: 2,
  // How often an open thread checks for the owner's reply, while one could arrive.
  pollSeconds: 10,
  // TODO: the public site key of your Turnstile widget (Cloudflare dashboard → Turnstile). Until then
  // production uses Cloudflare's always-pass test key too, which pairs with the test secret in
  // apps/api/.dev.vars.example and blocks no bots.
  turnstileSiteKey: "1x00000000000000000000AA",
  // Shows the optional "email me when Pat replies" field on referrals (POST /api/notify). Emails are
  // only sent once RESEND_API_KEY is set; without it the request is accepted and logged as skipped.
  notifyEnabled: true,
  emailRetentionDays: 30,
  // TODO: the starter questions, written about you. Keep one topic per question, in the same order.
  suggestedQuestions: [
    "What roles is Pat looking for?",
    "Has Pat shipped LLM features?",
    "Does Pat need visa sponsorship?",
    "What is Pat's tech stack?",
    "How soon does Pat reply?",
    "Are conversations saved?",
  ],
  suggestedTopics: ["Roles", "Shipped work", "Work authorization", "Stack", "Replies", "Privacy"],
};

export const isPlaceholder = (v: string | null) => v !== null && v.startsWith("[");
