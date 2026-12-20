CREATE TABLE `free_game_uses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team_id` integer NOT NULL,
	`game_id` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lifecycle_emails` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team_id` integer NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`sent_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `teams` ADD `has_logo` integer DEFAULT false;--> statement-breakpoint
CREATE UNIQUE INDEX `free_game_uses_team_game_idx` ON `free_game_uses` (`team_id`,`game_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `lifecycle_emails_team_kind_key_idx` ON `lifecycle_emails` (`team_id`,`kind`,`key`);--> statement-breakpoint
-- Existing teams may already have a logo: unknown until the first share image checks
UPDATE `teams` SET `has_logo` = NULL;
