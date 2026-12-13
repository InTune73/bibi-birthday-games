CREATE TABLE `game_prompt_scores` (
	`room_code` text NOT NULL,
	`game` text NOT NULL,
	`team_id` text NOT NULL,
	`points` integer NOT NULL,
	PRIMARY KEY(`room_code`, `game`, `team_id`),
	FOREIGN KEY (`room_code`) REFERENCES `game_rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
