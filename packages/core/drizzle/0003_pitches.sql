CREATE TABLE `pitches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`opportunity_id` integer NOT NULL,
	`job_id` integer,
	`run_id` integer,
	`version` integer NOT NULL,
	`landing_json` text NOT NULL,
	`digest_json` text NOT NULL,
	`lint_json` text NOT NULL,
	`status` text NOT NULL,
	`decision` text,
	`decision_note` text,
	`decided_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `pitches_opportunity` ON `pitches` (`opportunity_id`);--> statement-breakpoint
ALTER TABLE `concepts` ADD `pitch_id` integer;