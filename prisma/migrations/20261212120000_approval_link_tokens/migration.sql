-- CreateTable
CREATE TABLE "approval_link_tokens" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "approval_id" TEXT NOT NULL,
    "membership_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_link_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "approval_link_tokens_token_hash_key" ON "approval_link_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "approval_link_tokens_workspace_id_approval_id_idx" ON "approval_link_tokens"("workspace_id", "approval_id");

-- CreateIndex
CREATE INDEX "approval_link_tokens_workspace_id_membership_id_idx" ON "approval_link_tokens"("workspace_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_link_tokens_workspace_id_id_key" ON "approval_link_tokens"("workspace_id", "id");

-- AddForeignKey
ALTER TABLE "approval_link_tokens" ADD CONSTRAINT "approval_link_tokens_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_link_tokens" ADD CONSTRAINT "approval_link_tokens_workspace_id_approval_id_fkey" FOREIGN KEY ("workspace_id", "approval_id") REFERENCES "approvals"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_link_tokens" ADD CONSTRAINT "approval_link_tokens_workspace_id_membership_id_fkey" FOREIGN KEY ("workspace_id", "membership_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Only ever a hex SHA-256: never the token itself.
ALTER TABLE "approval_link_tokens" ADD CONSTRAINT "approval_link_tokens_hash_only" CHECK ("token_hash" ~ '^[0-9a-f]{64}$');

-- A link stops working the moment its approval stops waiting, however that
-- happens (decided, withdrawn, superseded), even by a path written later. A
-- decision revokes at its own decided_at, so a link can tell it was closed by
-- the decision rather than revoked before it.
CREATE FUNCTION "approval_links_revoke_on_close"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "approval_link_tokens"
     SET "revoked_at" = COALESCE(NEW."decided_at", CURRENT_TIMESTAMP)
   WHERE "workspace_id" = NEW."workspace_id"
     AND "approval_id" = NEW."id"
     AND "revoked_at" IS NULL;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "approvals_revoke_links" AFTER UPDATE OF "status" ON "approvals"
  FOR EACH ROW WHEN (OLD."status" = 'PENDING' AND NEW."status" <> 'PENDING')
  EXECUTE FUNCTION "approval_links_revoke_on_close"();
