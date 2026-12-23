// What an erasure (E11 S93) removes from E10's stored email and WhatsApp
// messages: the text, subject and sender of every message the person sent, the
// description a message of theirs gave a task (unless someone has rewritten it
// since), and the sender rules that name them. The message rows stay, empty, so
// that the history that points at them still opens ("the text was removed").
import { erasedEmail, REDACTED_TEXT, type Eraser } from "../../lib/data-requests";
import { hashSender } from "../../lib/inbound";

export const messageEraser: Eraser = {
  key: "inbound-messages",
  label: "Stored email and WhatsApp messages and sender rules",
  async erase({ tx, workspaceId, membershipId, userId, email, phone, former }) {
    // Also set for an invited person, whose erasure otherwise touches no history.
    await tx.$queryRawUnsafe("SELECT set_config('opentask.erasure', 'on', true)");
    const hashes = [email, phone, ...former.emails].flatMap((from) => (from ? [hashSender(from)] : []));
    // By who sent it, or by a change it made in their name (a number they had before).
    const found = await tx.$queryRawUnsafe<{ id: string; task_id: string | null; outcome: string }[]>(
      `SELECT m.id, m.task_id, m.outcome::text AS outcome FROM inbound_messages m
        WHERE m.workspace_id = $1
          AND (m.sender_hash = ANY($2::text[])
               OR EXISTS (SELECT 1 FROM activity_entries a
                           WHERE a.workspace_id = m.workspace_id
                             AND a.source_message_id = m.id AND a.actor_id = $3))`,
      workspaceId,
      hashes,
      membershipId,
    );
    const created = found.flatMap((m) => (m.outcome === "CREATED" && m.task_id ? [m.task_id] : []));
    if (created.length > 0) {
      await tx.$executeRawUnsafe(
        `UPDATE tasks t SET description = '', version = version + 1
          WHERE t.workspace_id = $1 AND t.id = ANY($2::text[]) AND t.description <> ''
            AND (SELECT a.source::text FROM activity_entries a
                  WHERE a.workspace_id = t.workspace_id AND a.entity_type = 'task'
                    AND a.entity_id = t.id AND a.field = 'description'
                  ORDER BY a.created_at DESC, a.sequence DESC LIMIT 1) = 'EMAIL'`,
        workspaceId,
        created,
      );
      // The log's copy of that text; it stands under the owner's name, not the sender's.
      await tx.$executeRawUnsafe(
        `UPDATE activity_entries a SET
            old_value = CASE WHEN a.old_value = made.new_value THEN $3 ELSE a.old_value END,
            new_value = CASE WHEN a.new_value = made.new_value THEN $3 ELSE a.new_value END
           FROM activity_entries made
          WHERE made.workspace_id = $1 AND made.entity_type = 'task' AND made.entity_id = ANY($2::text[])
            AND made.field = 'description' AND made.source = 'EMAIL' AND made.new_value <> $3
            AND a.workspace_id = made.workspace_id AND a.entity_type = 'task' AND a.entity_id = made.entity_id
            AND a.field = 'description'
            AND (a.old_value = made.new_value OR a.new_value = made.new_value)`,
        workspaceId,
        created,
        REDACTED_TEXT,
      );
    }
    if (found.length > 0) {
      await tx.$executeRawUnsafe(
        `UPDATE inbound_messages
            SET subject = NULL, body = NULL, sender = NULL, skipped_files = '{}', sender_hash = $3
          WHERE workspace_id = $1 AND id = ANY($2::text[])`,
        workspaceId,
        found.map((m) => m.id),
        hashSender(erasedEmail(userId ?? workspaceId)),
      );
    }
    const rules = await tx.$executeRawUnsafe(
      `DELETE FROM allowed_senders
        WHERE workspace_id = $1
          AND (membership_id = $2 OR (kind = 'EMAIL' AND value = ANY($3::text[])) OR (kind = 'PHONE' AND value = $4))`,
      workspaceId,
      membershipId,
      [email, ...former.emails].map((address) => address.toLowerCase()),
      phone,
    );
    return found.length + rules;
  },
};
