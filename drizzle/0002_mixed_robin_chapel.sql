CREATE TABLE `game_audio` (
	`room_code` text NOT NULL,
	`song_id` text NOT NULL,
	`object_key` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	PRIMARY KEY(`room_code`, `song_id`),
	FOREIGN KEY (`room_code`) REFERENCES `game_rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `game_tv` (
	`room_code` text PRIMARY KEY NOT NULL,
	`command_json` text DEFAULT '{}' NOT NULL,
	`status_json` text DEFAULT '{}' NOT NULL,
	`last_seen` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`room_code`) REFERENCES `game_rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
