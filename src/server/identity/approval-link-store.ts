// Finding a no-login approval link by the hash of its token (S43), before the
// workspace is known. It returns only the link's own columns; everything else
// is read through forWorkspace with the workspace found here.
import type { PrismaClient } from "../../generated/prisma/client";
import { defaultDbClient } from "../db";
import { isUsable } from "./usable";

export async function findApprovalLink(
  tokenHash: string,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isUsable(tokenHash)) return null;
  return db.approvalLinkToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      workspaceId: true,
      approvalId: true,
      membershipId: true,
      expiresAt: true,
      usedAt: true,
      revokedAt: true,
    },
  });
}
