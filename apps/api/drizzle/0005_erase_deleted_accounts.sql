-- The log of an org that still exists stays append-only. Once a deleted account has taken its org with it,
-- the rows left behind hold only personal data, so they may go too. See `services/erase.ts`.
DROP TRIGGER `audit_log_no_delete`;
--> statement-breakpoint
CREATE TRIGGER `audit_log_no_delete` BEFORE DELETE ON `audit_log`
WHEN OLD.`org_id` = '-' OR EXISTS (SELECT 1 FROM `orgs` WHERE `id` = OLD.`org_id`)
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;
