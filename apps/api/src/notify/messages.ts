// Plain-text email bodies. Plain text only: visitor-written text never lands in HTML.
import { CHAT } from "../chat/config";
import type { Email } from "./mailer";
import { NOTIFY } from "./config";

export function replyNotice(to: string, siteUrl: string, token: string): Email {
  return {
    to,
    subject: `${CHAT.ownerName} replied to your question`,
    text: [
      `${CHAT.ownerName} has replied to the question you asked in the chat.`,
      "",
      `Read the reply: ${siteUrl}/?reopen=${token}#ask`,
      "",
      `This link opens your conversation on any device. It stops working after ${NOTIFY.reopenLinkDays} days, when your email is deleted.`,
    ].join("\n"),
  };
}

export function ownerAlert(
  env: Env,
  conversationId: string,
  question: string,
  reason: string,
): Email {
  const q = question.length > 500 ? `${question.slice(0, 500)}…` : question;
  return {
    to: env.OWNER_EMAIL,
    subject: `New flag: ${reason}`,
    text: [
      `A chat was referred to you (${reason}).`,
      "",
      `Question: ${q}`,
      "",
      `Open it: ${env.SITE_URL}/admin/#${conversationId}`,
    ].join("\n"),
  };
}

export function contactEmail(
  env: Env,
  msg: { name: string | null; email: string; message: string },
): Email {
  return {
    to: env.OWNER_EMAIL,
    replyTo: msg.email,
    subject: "Contact form message", // fixed: no visitor text in the subject
    text: [
      `From: ${msg.name ? `${msg.name} <${msg.email}>` : msg.email}`,
      "",
      msg.message,
      "",
      "Reply to this email to answer them.",
    ].join("\n"),
  };
}

export function providerAlert(
  env: Env,
  provider: string,
  kind: string,
  detail: string,
  count: number,
): Email {
  return {
    to: env.OWNER_EMAIL,
    subject: `LLM provider failing: ${provider}`,
    text: [
      `${count} failures today (latest: ${kind}, ${detail.slice(0, 120)}).`,
      "",
      "The next provider that is on answers instead; if none is left, visitors get a referral or an error. Change the order in /admin, Providers.",
      "",
      'Logs: Cloudflare dashboard → chat-portfolio-api → Observability, event "llm_failover".',
    ].join("\n"),
  };
}

export function auditSummary(env: Env, count: number): Email {
  return {
    to: env.OWNER_EMAIL,
    subject: `Overnight check flagged ${count} ${count === 1 ? "answer" : "answers"}`,
    text: [
      "The overnight check found claims the cited passages don't support. No visitor was told.",
      "",
      `Review them: ${env.SITE_URL}/admin/`,
    ].join("\n"),
  };
}

export function backupFailedAlert(env: Env, detail: string): Email {
  return {
    to: env.OWNER_EMAIL,
    subject: "Database backup failed",
    text: [
      detail.slice(0, 200),
      "",
      "The next try is tomorrow's cron. D1 Time Travel still covers the last 7 days.",
    ].join("\n"),
  };
}
