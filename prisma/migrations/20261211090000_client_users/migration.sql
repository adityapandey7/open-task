-- AlterTable
ALTER TABLE "invitations" ADD COLUMN     "client_id" TEXT;

-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "client_id" TEXT;

-- CreateIndex
CREATE INDEX "invitations_workspace_id_client_id_idx" ON "invitations"("workspace_id", "client_id");

-- CreateIndex
CREATE INDEX "memberships_workspace_id_client_id_idx" ON "memberships"("workspace_id", "client_id");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_workspace_id_client_id_fkey" FOREIGN KEY ("workspace_id", "client_id") REFERENCES "client_companies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_workspace_id_client_id_fkey" FOREIGN KEY ("workspace_id", "client_id") REFERENCES "client_companies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A client user belongs to exactly one client company; nobody else has one.
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_client_role" CHECK (("role" = 'CLIENT') = ("client_id" IS NOT NULL));

-- Client invitations are allowed, and name the company they are for.
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_role_invitable";
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_invitable" CHECK ("role" IN ('MANAGER', 'MEMBER', 'GUEST', 'CLIENT'));
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_client_role" CHECK (("role" = 'CLIENT') = ("client_id" IS NOT NULL));
