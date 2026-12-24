CREATE TABLE `readings` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`taken_at` text NOT NULL,
	`mmol` real NOT NULL,
	`context` text NOT NULL,
	`message_id` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `readings_date_idx` ON `readings` (`date`);