CREATE TABLE `audits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`bundle_id` integer NOT NULL,
	`bundle_hash` text NOT NULL,
	`opportunity_id` integer NOT NULL,
	`job_id` integer,
	`run_id` integer,
	`harness_id` text,
	`model` text,
	`result_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`bundle_id`) REFERENCES `asset_bundles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `audits_bundle` ON `audits` (`bundle_id`);