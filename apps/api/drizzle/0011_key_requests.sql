CREATE TABLE `key_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`created_by` text NOT NULL,
	`secret_hash` text NOT NULL,
	`keys` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`opened_at` integer,
	`closed_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `environments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "key_requests_status_check" CHECK("key_requests"."status" in ('open','filled','cancelled','reported'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `key_requests_secret_idx` ON `key_requests` (`secret_hash`);--> statement-breakpoint
CREATE INDEX `key_requests_env_idx` ON `key_requests` (`environment_id`,`status`);--> statement-breakpoint
CREATE INDEX `key_requests_user_idx` ON `key_requests` (`created_by`,`created_at`);