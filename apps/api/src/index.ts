import { expireFlags } from "./admin/store";
import { ANALYTICS, deleteOldEvents } from "./analytics/events";
import { runBackup } from "./backup/export";
import { CHAT } from "./chat/config";
import { apiError } from "./lib/http";
import { log } from "./lib/log";
import { NOTIFY } from "./notify/config";
import { createMailer } from "./notify/mailer";
import { deleteExpiredEmails } from "./notify/store";
import { handleAdmin } from "./routes/admin";
import { runAudit } from "./learning/audit";
import { LEARNING } from "./learning/config";
import { createGroqProvider } from "./llm/groq";
import { getIndex } from "./kb/bundled";
import { handleChat } from "./routes/chat";
import { handleContact } from "./routes/contact";
import { handleEvent } from "./routes/event";
import { handleHealth } from "./routes/health";
import { handleChips } from "./routes/learning";
import { handleNotify } from "./routes/notify";
import { handleReopen } from "./routes/reopen";
import { handleThread, handleThreadLive } from "./routes/thread";

export { LiveRoom } from "./live/room";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/health") {
      if (request.method !== "GET") return apiError(405, "method_not_allowed", { allow: "GET" });
      return handleHealth(request, env);
    }

    if (pathname === "/api/chat") {
      if (request.method !== "POST") return apiError(405, "method_not_allowed", { allow: "POST" });
      return handleChat(request, env, ctx);
    }

    if (pathname === "/api/thread") {
      if (request.method !== "GET") return apiError(405, "method_not_allowed", { allow: "GET" });
      return handleThread(request, env);
    }

    if (pathname === "/api/thread/live") {
      if (request.method !== "GET") return apiError(405, "method_not_allowed", { allow: "GET" });
      return handleThreadLive(request, env);
    }

    if (pathname === "/api/chips") {
      if (request.method !== "GET") return apiError(405, "method_not_allowed", { allow: "GET" });
      return handleChips(env);
    }

    if (pathname === "/api/event") {
      if (request.method !== "POST") return apiError(405, "method_not_allowed", { allow: "POST" });
      return handleEvent(request, env);
    }

    if (pathname === "/api/notify") {
      if (request.method !== "POST") return apiError(405, "method_not_allowed", { allow: "POST" });
      return handleNotify(request, env);
    }

    if (pathname === "/api/reopen") {
      if (request.method !== "POST") return apiError(405, "method_not_allowed", { allow: "POST" });
      return handleReopen(request, env);
    }

    if (pathname === "/api/contact") {
      if (request.method !== "POST") return apiError(405, "method_not_allowed", { allow: "POST" });
      return handleContact(request, env);
    }

    if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) {
      return handleAdmin(request, env);
    }

    return apiError(404, "not_found");
  },

  // Daily (wrangler.jsonc triggers): close flags nobody answered in CHAT.flagExpiryDays and delete
  // notify emails older than NOTIFY.emailRetentionDays, delete analytics events older than
  // ANALYTICS.retentionDays and any visitor-hash salt from before today, and write a gzipped SQL dump
  // of D1 to R2, keeping BACKUP.retentionDays (src/backup/export.ts).
  async scheduled(controller, env): Promise<void> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - CHAT.flagExpiryDays * 86_400_000).toISOString();
    const closed = await expireFlags(env.DB, cutoff, now.toISOString());
    log("info", "flags_expired", { closed, cron: controller.cron });
    const emailCutoff = new Date(
      now.getTime() - NOTIFY.emailRetentionDays * 86_400_000,
    ).toISOString();
    const deleted = await deleteExpiredEmails(env.DB, emailCutoff);
    log("info", "notify_emails_deleted", { deleted, cron: controller.cron });
    const eventCutoff = new Date(
      now.getTime() - ANALYTICS.retentionDays * 86_400_000,
    ).toISOString();
    const events = await deleteOldEvents(env.DB, eventCutoff, now.toISOString().slice(0, 10));
    log("info", "events_deleted", { deleted: events, cron: controller.cron });
    await runBackup(env, createMailer(env)); // never throws; so it can't hold up the cleanups
    // Last, so a slow or failing audit can't stop the cleanup above. Paced; a few minutes at most.
    try {
      await runAudit(env.DB, {
        llm: createGroqProvider({ apiKey: env.GROQ_API_KEY, model: LEARNING.audit.model }),
        index: getIndex(),
        mailer: createMailer(env),
        env,
      });
    } catch (err) {
      log("error", "audit_failed", { message: err instanceof Error ? err.message : String(err) });
    }
  },
} satisfies ExportedHandler<Env>;
