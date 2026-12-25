CREATE TABLE `audit_shared_keys` (
	`audit_id` text NOT NULL,
	`source_secret_id` text NOT NULL,
	`version` integer NOT NULL,
	PRIMARY KEY(`audit_id`, `source_secret_id`),
	FOREIGN KEY (`audit_id`) REFERENCES `audit_log`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `audit_shared_keys_source_idx` ON `audit_shared_keys` (`source_secret_id`,"audit_id" desc);--> statement-breakpoint
CREATE TABLE `secret_links` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`key` text NOT NULL,
	`source_secret_id` text NOT NULL,
	`created_by_type` text NOT NULL,
	`created_by_id` text,
	`created_by_name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`environment_id`) REFERENCES `environments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_secret_id`) REFERENCES `secrets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `secret_links_env_key_idx` ON `secret_links` (`environment_id`,`key`);--> statement-breakpoint
CREATE INDEX `secret_links_source_idx` ON `secret_links` (`source_secret_id`);--> statement-breakpoint
CREATE INDEX `secret_links_stats_idx` ON `secret_links` (`org_id`,`project_id`,`environment_id`,`key`);--> statement-breakpoint
ALTER TABLE `projects` ADD `kind` text DEFAULT 'project' NOT NULL;--> statement-breakpoint
ALTER TABLE `vercel_vars` ADD `secret_id` text;--> statement-breakpoint
-- The code checks all of this first. These keep a mistake in it from handing one org's keys to another.
CREATE TRIGGER `secret_links_check` BEFORE INSERT ON `secret_links`
BEGIN
  SELECT RAISE(ABORT, 'secret_links: not a shared key of this org')
  WHERE NOT EXISTS (
    SELECT 1 FROM `secrets` s JOIN `projects` p ON p.`id` = s.`project_id`
    WHERE s.`id` = NEW.`source_secret_id` AND s.`org_id` = NEW.`org_id` AND p.`org_id` = NEW.`org_id` AND p.`kind` = 'shared'
  );
  SELECT RAISE(ABORT, 'secret_links: not an environment of this org')
  WHERE NOT EXISTS (
    SELECT 1 FROM `environments` e JOIN `projects` p ON p.`id` = e.`project_id`
    WHERE e.`id` = NEW.`environment_id` AND e.`org_id` = NEW.`org_id` AND p.`id` = NEW.`project_id` AND p.`kind` = 'project'
  );
  SELECT RAISE(ABORT, 'secret_links: the key has a value of its own')
  WHERE EXISTS (SELECT 1 FROM `secrets` WHERE `environment_id` = NEW.`environment_id` AND `key` = NEW.`key`);
END;
--> statement-breakpoint
CREATE TRIGGER `secret_links_no_update` BEFORE UPDATE ON `secret_links`
BEGIN
  SELECT RAISE(ABORT, 'secret_links: delete the link and make a new one');
END;
--> statement-breakpoint
CREATE TRIGGER `secrets_not_linked` BEFORE INSERT ON `secrets`
WHEN EXISTS (SELECT 1 FROM `secret_links` WHERE `environment_id` = NEW.`environment_id` AND `key` = NEW.`key`)
BEGIN
  SELECT RAISE(ABORT, 'secrets: the key is a link');
END;
--> statement-breakpoint
CREATE TRIGGER `audit_shared_keys_no_update` BEFORE UPDATE ON `audit_shared_keys`
BEGIN
  SELECT RAISE(ABORT, 'audit_shared_keys is append-only');
END;
--> statement-breakpoint
-- They go with their row in the log, and that one only goes when its org is gone. See 0005.
CREATE TRIGGER `audit_shared_keys_no_delete` BEFORE DELETE ON `audit_shared_keys`
WHEN EXISTS (SELECT 1 FROM `audit_log` WHERE `id` = OLD.`audit_id`)
BEGIN
  SELECT RAISE(ABORT, 'audit_shared_keys is append-only');
END;
