// Owner-picked suggested questions. The list is replaced as a whole, in one batch.
import type { Chip } from "../contract";

export async function getChips(db: D1Database): Promise<Chip[]> {
  const { results } = await db
    .prepare("SELECT question, topic FROM chips ORDER BY position")
    .all<Chip>();
  return results;
}

export function replaceChipsStatements(db: D1Database, chips: Chip[]): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM chips"),
    ...chips.map((chip, position) =>
      db
        .prepare("INSERT INTO chips (position, question, topic) VALUES (?, ?, ?)")
        .bind(position, chip.question, chip.topic),
    ),
  ];
}
