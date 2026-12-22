// A person's own phone number and WhatsApp consent (S40). It is here, with the
// unscoped client, because these columns belong to the user, not to a workspace.
// Every function takes the signed-in user's id and nothing else names a user, so
// nobody can read or change someone else's.
import type { PrismaClient } from "../../generated/prisma/client";
import type { WhatsAppConsent } from "../../lib/whatsapp-consent";
import { defaultDbClient } from "../db";
import { inTransaction } from "./auth-store";
import { isUsable } from "./usable";

const CONSENT = {
  phone: true,
  whatsappOptInAt: true,
  whatsappOptOutAt: true,
  whatsappRepliesReviewedAt: true,
} as const;

export async function findOwnConsent(
  userId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<WhatsAppConsent | null> {
  if (!isUsable(userId)) return null;
  return db.user.findUnique({ where: { id: userId }, select: CONSENT });
}

/**
 * Changes the consent columns of one user. `decide` sees the stored values
 * (locked, so two saves at once cannot both think they turned it on) and returns
 * the new ones, or null to change nothing; whatever it returns is the result.
 */
export function updateOwnConsent<Outcome>(
  userId: string,
  decide: (
    current: WhatsAppConsent,
  ) => { write: WhatsAppConsent | null; outcome: Outcome },
  db: PrismaClient = defaultDbClient(),
): Promise<Outcome | null> {
  if (!isUsable(userId)) return Promise.resolve(null);
  return inTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const current = await tx.user.findUnique({
      where: { id: userId },
      select: CONSENT,
    });
    if (!current) return null;
    const { write, outcome } = decide(current);
    if (write) await tx.user.update({ where: { id: userId }, data: write });
    return outcome;
  });
}
