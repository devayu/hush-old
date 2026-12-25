ALTER TABLE `api_tokens` ADD `login` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `api_tokens` ADD `parent_id` text;