CREATE TABLE `environment_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`environment_id` text NOT NULL,
	`master_key_id` text NOT NULL,
	`wrapped_key` blob NOT NULL,
	`recovery_key_id` text,
	`recovery_wrapped_key` blob,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`environment_id`) REFERENCES `environments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `environment_keys_environment_id_unique` ON `environment_keys` (`environment_id`);