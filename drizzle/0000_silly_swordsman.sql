CREATE TABLE `game_answers` (
	`round_id` text NOT NULL,
	`player_id` text NOT NULL,
	`value` text NOT NULL,
	`submitted_at` integer NOT NULL,
	PRIMARY KEY(`round_id`, `player_id`),
	FOREIGN KEY (`round_id`) REFERENCES `game_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player_id`) REFERENCES `game_players`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `game_awards` (
	`round_id` text NOT NULL,
	`team_id` text NOT NULL,
	`points` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`round_id`, `team_id`),
	FOREIGN KEY (`round_id`) REFERENCES `game_rounds`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `game_players` (
	`id` text PRIMARY KEY NOT NULL,
	`room_code` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`team_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`joined_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`room_code`) REFERENCES `game_rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `players_token_hash` ON `game_players` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `players_room_name` ON `game_players` (`room_code`,`name_key`) WHERE "game_players"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX `players_room` ON `game_players` (`room_code`);--> statement-breakpoint
CREATE TABLE `game_rooms` (
	`code` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`config_json` text NOT NULL,
	`current_round_id` text,
	`closed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `game_rounds` (
	`id` text PRIMARY KEY NOT NULL,
	`room_code` text NOT NULL,
	`game` text NOT NULL,
	`item_id` text NOT NULL,
	`snapshot_json` text NOT NULL,
	`phase` text DEFAULT 'ready' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`room_code`) REFERENCES `game_rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rounds_room_game_item` ON `game_rounds` (`room_code`,`game`,`item_id`);