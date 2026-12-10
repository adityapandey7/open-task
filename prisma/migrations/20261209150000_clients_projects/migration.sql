-- Case-insensitive text, so that the database itself keeps names unique
-- ignoring case. A trusted extension: no superuser needed.
CREATE EXTENSION IF NOT EXISTS citext;

-- CreateTable
CREATE TABLE "client_companies" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" CITEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "client_companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_managers" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "membership_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_managers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "name" CITEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_companies_workspace_id_id_key" ON "client_companies"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_companies_workspace_id_name_key" ON "client_companies"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "client_managers_workspace_id_membership_id_idx" ON "client_managers"("workspace_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_managers_workspace_id_id_key" ON "client_managers"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_managers_workspace_id_client_id_membership_id_key" ON "client_managers"("workspace_id", "client_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_workspace_id_id_key" ON "projects"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_workspace_id_client_id_name_key" ON "projects"("workspace_id", "client_id", "name");

-- AddForeignKey
ALTER TABLE "client_companies" ADD CONSTRAINT "client_companies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_managers" ADD CONSTRAINT "client_managers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_managers" ADD CONSTRAINT "client_managers_workspace_id_client_id_fkey" FOREIGN KEY ("workspace_id", "client_id") REFERENCES "client_companies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_managers" ADD CONSTRAINT "client_managers_workspace_id_membership_id_fkey" FOREIGN KEY ("workspace_id", "membership_id") REFERENCES "memberships"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_client_id_fkey" FOREIGN KEY ("workspace_id", "client_id") REFERENCES "client_companies"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Not expressible in the Prisma schema.
ALTER TABLE "client_companies" ADD CONSTRAINT "client_companies_name_usable" CHECK ("name"::text = btrim("name"::text) AND char_length("name"::text) BETWEEN 1 AND 100);
ALTER TABLE "projects" ADD CONSTRAINT "projects_name_usable" CHECK ("name"::text = btrim("name"::text) AND char_length("name"::text) BETWEEN 1 AND 100);
