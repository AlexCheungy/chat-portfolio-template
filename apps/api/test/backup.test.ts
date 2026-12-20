import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { runBackup, sqlLiteral } from "../src/backup/export";
import { fakeMailer } from "./helpers";
import { seedThread } from "./seed";

const gunzip = async (body: ReadableStream) =>
  new Response(body.pipeThrough(new DecompressionStream("gzip"))).text();

describe("sqlLiteral", () => {
  it("escapes quotes, nulls, numbers and blobs", () => {
    expect(sqlLiteral("O'Brien")).toBe("'O''Brien'");
    expect(sqlLiteral(null)).toBe("NULL");
    expect(sqlLiteral(3)).toBe("3");
    expect(sqlLiteral(NaN)).toBe("NULL");
    expect(sqlLiteral(new Uint8Array([1, 255]))).toBe("X'01ff'");
  });
});

describe("runBackup (real local D1 and R2)", () => {
  it("writes a gzipped dump without the private tables and drops old dumps", async () => {
    const { id } = await seedThread({ messages: [{ sender: "visitor", text: "hello" }] });
    await env.DB.prepare(
      "INSERT OR REPLACE INTO notify_emails (conversation_id, email, created_at) VALUES (?, 'a@b.co', '2026-12-01')",
    )
      .bind(id)
      .run();
    await env.DB.prepare(
      "INSERT OR REPLACE INTO analytics_salt (day, salt) VALUES ('2026-12-01', 'ff')",
    ).run();
    await env.BACKUPS.put("d1/2026-11-01.sql.gz", "old");
    await env.BACKUPS.put("d1/2026-12-01.sql.gz", "recent");

    const { mailer, sent } = fakeMailer();
    await runBackup(env, mailer, new Date("2026-12-16T06:00:00Z"));

    const obj = await env.BACKUPS.get("d1/2026-12-16.sql.gz");
    expect(obj).not.toBeNull();
    const sql = await gunzip(obj!.body);
    expect(sql).toContain("PRAGMA defer_foreign_keys = true;");
    expect(sql).toContain("CREATE TABLE visitors");
    expect(sql).toContain('INSERT INTO "messages"');
    expect(sql).not.toMatch(/(TABLE|INTO) "?notify_emails/);
    expect(sql).not.toMatch(/(TABLE|INTO) "?analytics_salt/);
    expect(sql).not.toContain("a@b.co");
    expect(await env.BACKUPS.head("d1/2026-11-01.sql.gz")).toBeNull();
    expect(await env.BACKUPS.head("d1/2026-12-01.sql.gz")).not.toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("emails the owner and resolves when the write fails", async () => {
    const { mailer, sent } = fakeMailer();
    const broken = {
      ...env,
      BACKUPS: {
        put: async () => {
          throw new Error("no bucket");
        },
      } as unknown as R2Bucket,
    } as Env;
    await expect(runBackup(broken, mailer)).resolves.toBeUndefined();
    expect(sent.map((s) => s.kind)).toEqual(["backup_failed"]);
  });

  it("skips quietly when no bucket is bound", async () => {
    const { mailer, sent } = fakeMailer();
    await expect(runBackup({ ...env, BACKUPS: undefined } as Env, mailer)).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
  });
});
