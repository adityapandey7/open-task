-- AlterEnum
-- An email that was queued for someone who has since been deactivated, or who
-- can no longer see the task, is ended as SKIPPED at delivery (E07 S60), as a
-- WhatsApp message is when consent is withdrawn.
ALTER TYPE "EmailStatus" ADD VALUE 'SKIPPED';
