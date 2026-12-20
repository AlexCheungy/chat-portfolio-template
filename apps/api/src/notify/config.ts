// Phase 7 email settings. Kept apart from chat/config.ts.
export const NOTIFY = {
  emailRetentionDays: 30, // the front end's site.emailRetentionDays says the same
  reopenLinkDays: 30,
  emailsPerDay: 80, // Resend free allows 100/day; the rest is headroom
  maxEmailChars: 254,
  maxBodyBytes: 4096,
  maxTurnstileTokenChars: 2048,
  contact: { maxNameChars: 100, maxMessageChars: 2000 },
  resendUrl: "https://api.resend.com/emails",
} as const;

// shortcut: a loose shape check, not RFC 5322; the real test is whether mail arrives.
export const isEmail = (v: unknown): v is string =>
  typeof v === "string" && v.length <= NOTIFY.maxEmailChars && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
