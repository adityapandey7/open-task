-- E08 S67: Simple (false) or Advanced mode. Every existing workspace stays Simple.
ALTER TABLE "workspaces" ADD COLUMN "advanced_mode" BOOLEAN NOT NULL DEFAULT false;
