// Daily D1 dump to R2 (cron in src/index.ts). A plain SQL dump restores with `wrangler d1 execute`.
import { log } from "../lib/log";
import type { Mailer } from "../notify/mailer";
import { backupFailedAlert } from "../notify/messages";

export const BACKUP = {
  prefix: "d1/",
  retentionDays: 30,
  // Privacy: notify emails are promised deletion after 30 days, and past days' salts must never be
  // kept (Phase 8). A backup must not outlive either promise, so neither table is exported.
  excludeTables: ["notify_emails", "analytics_salt"],
} as const;

export function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "bigint") return String(v);
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
    const bytes =
      v instanceof ArrayBuffer
        ? new Uint8Array(v)
        : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `X'${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}'`;
  }
  return `'${String(v).replaceAll("'", "''")}'`;
}

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

type SchemaRow = { type: string; name: string; tbl_name: string; sql: string };

export async function dumpDatabase(db: D1Database): Promise<string> {
  const { results } = await db
    .prepare(
      `SELECT type, name, tbl_name, sql FROM sqlite_master
       WHERE type IN ('table','index') AND sql IS NOT NULL
         AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
       ORDER BY type DESC, name`, // tables first: 'table' > 'index'
    )
    .all<SchemaRow>();
  const kept = results.filter(
    (r) => !(BACKUP.excludeTables as readonly string[]).includes(r.tbl_name),
  );
  const lines = [
    `-- chat-portfolio D1 dump ${new Date().toISOString()}`,
    "PRAGMA defer_foreign_keys = true;",
  ];
  // shortcut: whole tables in memory; fine at this size (events are capped per day). Page with
  // LIMIT/OFFSET if the dump nears the Worker's 128 MB.
  for (const t of kept.filter((r) => r.type === "table")) {
    lines.push(`${t.sql};`);
    const rows = await db.prepare(`SELECT * FROM ${ident(t.name)}`).all<Record<string, unknown>>();
    for (const row of rows.results) {
      const cols = Object.keys(row);
      lines.push(
        `INSERT INTO ${ident(t.name)} (${cols.map(ident).join(", ")}) VALUES (${cols.map((c) => sqlLiteral(row[c])).join(", ")});`,
      );
    }
  }
  for (const i of kept.filter((r) => r.type === "index")) lines.push(`${i.sql};`);
  return lines.join("\n") + "\n";
}

/** Never throws: a failed backup logs and emails the owner, and tomorrow's cron tries again. */
export async function runBackup(env: Env, mailer: Mailer, now = new Date()): Promise<void> {
  // Optional: no R2 bucket bound (see wrangler.jsonc) means no backups, not an error.
  if (!env.BACKUPS) {
    log("info", "backup_skipped", { reason: "no_bucket" });
    return;
  }
  const bucket = env.BACKUPS;
  try {
    const sql = await dumpDatabase(env.DB);
    // R2 needs a body of known length, so compress to a buffer first.
    const gz = await new Response(
      new Blob([sql]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer();
    const key = `${BACKUP.prefix}${now.toISOString().slice(0, 10)}.sql.gz`;
    await bucket.put(key, gz, { httpMetadata: { contentType: "application/gzip" } });
    const cutoff = `${BACKUP.prefix}${new Date(now.getTime() - BACKUP.retentionDays * 86_400_000).toISOString().slice(0, 10)}`;
    // shortcut: one list() page (1,000 keys) is plenty for 30 daily keys.
    const old = (await bucket.list({ prefix: BACKUP.prefix })).objects
      .map((o) => o.key)
      .filter((k) => k < cutoff);
    if (old.length) await bucket.delete(old);
    log("info", "backup_written", { key, bytes: gz.byteLength, deleted: old.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log("error", "backup_failed", { message });
    await mailer.send(backupFailedAlert(env, message), "backup_failed");
  }
}
