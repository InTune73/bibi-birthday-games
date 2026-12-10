CREATE TABLE `game_team_answers` (
	`round_id` text NOT NULL,
	`team_id` text NOT NULL,
	`value` text NOT NULL,
	`submitted_at` integer NOT NULL,
	`submitted_by` text,
	PRIMARY KEY(`round_id`, `team_id`),
	FOREIGN KEY (`round_id`) REFERENCES `game_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`submitted_by`) REFERENCES `game_players`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `game_players` ADD `is_team_session` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `players_one_active_team_phone` ON `game_players` (`room_code`,`team_id`) WHERE "game_players"."is_team_session" = 1 AND "game_players"."revoked_at" IS NULL;