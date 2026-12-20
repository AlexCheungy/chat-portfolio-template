// D1 queries for Phase 7 notifications.

/** One email per conversation; submitting again replaces it and restarts the 30 days. */
export async function saveNotifyEmail(
  db: D1Database,
  conversationId: string,
  email: string,
  now: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO notify_emails (conversation_id, email, created_at) VALUES (?, ?, ?)
       ON CONFLICT(conversation_id) DO UPDATE SET email = excluded.email, created_at = excluded.created_at`,
    )
    .bind(conversationId, email, now)
    .run();
}

export async function getNotifyEmail(
  db: D1Database,
  conversationId: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT email FROM notify_emails WHERE conversation_id = ?")
    .bind(conversationId)
    .first<{ email: string }>();
  return row?.email ?? null;
}

export async function deleteExpiredEmails(db: D1Database, cutoff: string): Promise<number> {
  const { meta } = await db
    .prepare("DELETE FROM notify_emails WHERE created_at < ?")
    .bind(cutoff)
    .run();
  return meta.changes;
}

/** Any flag, any status: the email field only exists once a chat was referred. */
export async function hasFlag(db: D1Database, conversationId: string): Promise<boolean> {
  return (
    (await db
      .prepare("SELECT 1 FROM flags WHERE conversation_id = ? LIMIT 1")
      .bind(conversationId)
      .first()) !== null
  );
}

/**
 * True when this turn's message holds the thread's only open flag, i.e. the turn opened a new
 * "needs attention" episode. A skipped follow_up insert or a second referral returns false.
 */
export async function isOnlyOpenFlag(
  db: D1Database,
  conversationId: string,
  messageId: string,
): Promise<boolean> {
  const { results } = await db
    .prepare("SELECT message_id FROM flags WHERE conversation_id = ? AND status = 'open' LIMIT 2")
    .bind(conversationId)
    .all<{ message_id: string }>();
  return results.length === 1 && results[0].message_id === messageId;
}

export async function conversationVisitor(
  db: D1Database,
  conversationId: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT visitor_id FROM conversations WHERE id = ?")
    .bind(conversationId)
    .first<{ visitor_id: string }>();
  return row?.visitor_id ?? null;
}

/** Atomically counts one email for `day`; false once `cap` is reached (the WHERE skips the update). */
export async function takeEmailSlot(db: D1Database, day: string, cap: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO usage_daily (day, emails) VALUES (?1, 1)
       ON CONFLICT(day) DO UPDATE SET emails = emails + 1 WHERE emails < ?2
       RETURNING emails`,
    )
    .bind(day, cap)
    .first();
  return row !== null;
}
