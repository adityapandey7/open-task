// Finding a forwarding address by its token (E10 S80), before the workspace is
// known: mail arrives with no workspace (S81 uses this). The token is a secret:
// the lookup is by the whole value, and nothing here logs it.
import type { PrismaClient } from "../../generated/prisma/client";
import { isCaptureToken } from "../../lib/capture";
import { defaultDbClient } from "../db";

/**
 * The address a token belongs to, or null when the token is not one that is in
 * use: unknown, malformed, or replaced by a rotation. A switched-off address is
 * still found (with `active` false) so that mail to it can be recorded.
 */
export async function findCaptureAddress(
  token: unknown,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isCaptureToken(token)) return null;
  return db.captureAddress.findUnique({
    where: { token },
    select: { id: true, workspaceId: true, projectId: true, active: true },
  });
}
