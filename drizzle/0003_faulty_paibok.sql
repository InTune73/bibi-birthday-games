ALTER TABLE `game_tv` ADD `short_code` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tv_short_code` ON `game_tv` (`short_code`);