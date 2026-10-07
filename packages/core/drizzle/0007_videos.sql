CREATE TABLE `videos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`opportunity_id` integer NOT NULL,
	`pitch_id` integer NOT NULL,
	`job_id` integer,
	`run_id` integer,
	`meta_json` text NOT NULL,
	`files_json` text NOT NULL,
	`report_json` text NOT NULL,
	`file` text NOT NULL,
	`poster` text,
	`duration_sec` real NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `videos_pitch` ON `videos` (`pitch_id`);--> statement-breakpoint
CREATE INDEX `videos_opportunity` ON `videos` (`opportunity_id`);