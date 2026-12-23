// What an erasure (E11 S141) removes from the messages the app sent out. Those to
// the person: the WhatsApp parameters (their emails are emptied by the identity
// store). Those to other people: the person's name, email and phone, and the
// comment or note of theirs that an email quotes. Such a message is otherwise left
// as it was, and one that still waits is still sent, without them. The runs of a
// repeating task keep the owner's name as text, so that goes too.
//
// The person is found by how a message words them. Somebody with exactly the same
// name is therefore taken out of old messages as well: too much rather than too
// little.
import { ERASED_NAME, type Eraser, type EraserTx } from "../../lib/data-requests";
import { withoutPerson, wordsFor, type Named } from "../../lib/sent-text";

/** Messages read at a time. */
const PAGE = 500;

async function cleanEmails(tx: EraserTx, workspaceId: string, person: Named): Promise<number> {
  let cleaned = 0;
  let after = "";
  for (;;) {
    const rows = await tx.$queryRawUnsafe<{ id: string; subject: string; body: string }[]>(
      `SELECT id, subject, body FROM outbound_emails m
        WHERE workspace_id = $1 AND id > $2
          AND EXISTS (SELECT 1 FROM unnest($3::text[]) AS word
                       WHERE strpos(m.subject, word) > 0 OR strpos(m.body, word) > 0)
        ORDER BY id LIMIT ${PAGE}`,
      workspaceId,
      after,
      wordsFor(person),
    );
    const changed = rows.flatMap((row) => {
      const subject = withoutPerson(row.subject, person);
      const body = withoutPerson(row.body, person);
      return subject === row.subject && body === row.body ? [] : [{ id: row.id, subject, body }];
    });
    if (changed.length > 0) {
      cleaned += await tx.$executeRawUnsafe(
        `UPDATE outbound_emails m SET subject = c.subject, body = c.body
           FROM unnest($2::text[], $3::text[], $4::text[]) AS c(id, subject, body)
          WHERE m.workspace_id = $1 AND m.id = c.id`,
        workspaceId,
        changed.map((row) => row.id),
        changed.map((row) => row.subject),
        changed.map((row) => row.body),
      );
    }
    if (rows.length < PAGE) return cleaned;
    after = rows[rows.length - 1].id;
  }
}

async function cleanWhatsApp(tx: EraserTx, workspaceId: string, person: Named): Promise<number> {
  let cleaned = 0;
  let after = "";
  for (;;) {
    const rows = await tx.$queryRawUnsafe<{ id: string; params: unknown }[]>(
      `SELECT id, params FROM outbound_whatsapp m
        WHERE workspace_id = $1 AND id > $2 AND jsonb_typeof(params) = 'object'
          AND EXISTS (SELECT 1 FROM jsonb_each_text(m.params) AS p, unnest($3::text[]) AS word
                       WHERE strpos(p.value, word) > 0)
        ORDER BY id LIMIT ${PAGE}`,
      workspaceId,
      after,
      wordsFor(person),
    );
    const changed = rows.flatMap((row) => {
      const before = row.params as Record<string, unknown>;
      const params = Object.fromEntries(
        Object.entries(before).map(([key, value]) => [
          key,
          typeof value === "string" ? withoutPerson(value, person) : value,
        ]),
      );
      return JSON.stringify(params) === JSON.stringify(before)
        ? []
        : [{ id: row.id, params: JSON.stringify(params) }];
    });
    if (changed.length > 0) {
      cleaned += await tx.$executeRawUnsafe(
        `UPDATE outbound_whatsapp m SET params = c.params::jsonb
           FROM unnest($2::text[], $3::text[]) AS c(id, params)
          WHERE m.workspace_id = $1 AND m.id = c.id`,
        workspaceId,
        changed.map((row) => row.id),
        changed.map((row) => row.params),
      );
    }
    if (rows.length < PAGE) return cleaned;
    after = rows[rows.length - 1].id;
  }
}

export const sentEraser: Eraser = {
  key: "sent-messages",
  label: "Their name and words in sent messages and repeating task records",
  async erase({ tx, workspaceId, userId, name, email, phone, former }) {
    const person: Named = { name, email, phone, former };
    // Theirs. A failed try may have left the number in the error text.
    const own = await tx.$executeRawUnsafe(
      `UPDATE outbound_whatsapp
          SET params = '{}', last_error = CASE WHEN status = 'SKIPPED' THEN last_error END
        WHERE user_id = $1 AND (params <> '{}' OR (status <> 'SKIPPED' AND last_error IS NOT NULL))`,
      userId,
    );
    const emails = await cleanEmails(tx, workspaceId, person);
    const chats = await cleanWhatsApp(tx, workspaceId, person);
    const runs = await tx.$executeRawUnsafe(
      `UPDATE recurrence_runs SET owner_name = $2
        WHERE workspace_id = $1 AND owner_name = ANY($3::text[])`,
      workspaceId,
      ERASED_NAME,
      [name, email, ...former.names, ...former.emails].filter((word) => word !== null),
    );
    return own + emails + chats + runs;
  },
};
