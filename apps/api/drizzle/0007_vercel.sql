CREATE TABLE `vercel_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`installation_id` text NOT NULL,
	`team_id` text,
	`vercel_user_id` text,
	`team_name` text NOT NULL,
	`user_id` text,
	`add_new` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`broken_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vercel_connections_org_id_unique` ON `vercel_connections` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `vercel_connections_installation_id_unique` ON `vercel_connections` (`installation_id`);--> statement-breakpoint
CREATE TABLE `vercel_links` (
	`project_id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`vercel_project_id` text NOT NULL,
	`vercel_project_name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `vercel_connections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vercel_links_project_idx` ON `vercel_links` (`connection_id`,`vercel_project_id`);--> statement-breakpoint
CREATE TABLE `vercel_targets` (
	`project_id` text NOT NULL,
	`target` text NOT NULL,
	`environment_id` text NOT NULL,
	`synced_revision` integer DEFAULT -1 NOT NULL,
	`synced_at` integer,
	`error` text,
	`skipped` text DEFAULT '[]' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer,
	PRIMARY KEY(`project_id`, `target`),
	FOREIGN KEY (`project_id`) REFERENCES `vercel_links`(`project_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`environment_id`) REFERENCES `environments`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "vercel_targets_target_check" CHECK("vercel_targets"."target" in ('production','preview','development'))
);
--> statement-breakpoint
CREATE INDEX `vercel_targets_env_idx` ON `vercel_targets` (`environment_id`);--> statement-breakpoint
CREATE TABLE `vercel_vars` (
	`project_id` text NOT NULL,
	`target` text NOT NULL,
	`key` text NOT NULL,
	`version` integer NOT NULL,
	PRIMARY KEY(`project_id`, `target`, `key`),
	FOREIGN KEY (`project_id`,`target`) REFERENCES `vercel_targets`(`project_id`,`target`) ON UPDATE no action ON DELETE cascade
);
