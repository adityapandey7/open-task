-- E10 S86: confirming or dismissing a reported "Done" tells people in the app:
-- the confirmers when a report arrives, the reporter when it is decided.
ALTER TYPE "NotificationEvent" ADD VALUE IF NOT EXISTS 'REPORT_ARRIVED';
ALTER TYPE "NotificationEvent" ADD VALUE IF NOT EXISTS 'REPORT_DECIDED';
