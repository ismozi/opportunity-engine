CREATE TABLE `approvals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`gate` text NOT NULL,
	`status` text NOT NULL,
	`opportunity_id` integer,
	`concept_id` integer,
	`bundle_id` integer,
	`bundle_hash` text,
	`summary` text NOT NULL,
	`details_json` text,
	`requested_at` text NOT NULL,
	`decided_at` text,
	`decided_by` text,
	`note` text,
	`job_id` integer,
	`result_json` text
);
--> statement-breakpoint
CREATE INDEX `approvals_status` ON `approvals` (`status`);--> statement-breakpoint
CREATE TABLE `asset_bundles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`concept_id` integer NOT NULL,
	`opportunity_id` integer NOT NULL,
	`job_id` integer,
	`run_id` integer,
	`version` integer NOT NULL,
	`hash` text NOT NULL,
	`landing_json` text NOT NULL,
	`kit_json` text NOT NULL,
	`lint_json` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `asset_bundles_concept` ON `asset_bundles` (`concept_id`);--> statement-breakpoint
CREATE TABLE `concepts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`opportunity_id` integer NOT NULL,
	`job_id` integer,
	`run_id` integer,
	`idx` integer NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`promise` text NOT NULL,
	`target_customer` text NOT NULL,
	`data_json` text NOT NULL,
	`test_plan_json` text NOT NULL,
	`plan_locked_at` text,
	`plan_amendments_json` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `concepts_slug` ON `concepts` (`slug`);--> statement-breakpoint
CREATE INDEX `concepts_opportunity` ON `concepts` (`opportunity_id`);--> statement-breakpoint
CREATE TABLE `edge_cursors` (
	`stream` text PRIMARY KEY NOT NULL,
	`cursor` integer NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `posts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`concept_id` integer NOT NULL,
	`test_id` text,
	`thread_url` text NOT NULL,
	`platform` text,
	`posted_at` text NOT NULL,
	`note` text,
	`replies` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `signups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`edge_id` integer NOT NULL,
	`test_id` text NOT NULL,
	`variant` text,
	`email` text NOT NULL,
	`consented_at` text NOT NULL,
	`consent_text_hash` text,
	`unsubscribed_at` text,
	`utm_source` text,
	`utm_medium` text,
	`utm_campaign` text,
	`referrer_host` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signups_edge` ON `signups` (`edge_id`);--> statement-breakpoint
CREATE INDEX `signups_test` ON `signups` (`test_id`);--> statement-breakpoint
CREATE TABLE `survey_answers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`edge_id` integer NOT NULL,
	`signup_edge_id` integer NOT NULL,
	`test_id` text NOT NULL,
	`answers_json` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `survey_answers_edge` ON `survey_answers` (`edge_id`);--> statement-breakpoint
CREATE TABLE `test_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`edge_id` integer NOT NULL,
	`test_id` text NOT NULL,
	`variant` text,
	`type` text NOT NULL,
	`path` text,
	`referrer_host` text,
	`utm_source` text,
	`utm_medium` text,
	`utm_campaign` text,
	`utm_content` text,
	`utm_term` text,
	`value` text,
	`visitor_hash` text,
	`country` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `test_events_edge` ON `test_events` (`edge_id`);--> statement-breakpoint
CREATE INDEX `test_events_test` ON `test_events` (`test_id`,`type`);--> statement-breakpoint
CREATE TABLE `tests` (
	`id` text PRIMARY KEY NOT NULL,
	`opportunity_id` integer NOT NULL,
	`concept_id` integer NOT NULL,
	`bundle_id` integer NOT NULL,
	`approval_id` integer NOT NULL,
	`project_name` text NOT NULL,
	`url` text,
	`target` text NOT NULL,
	`status` text NOT NULL,
	`plan_json` text NOT NULL,
	`started_at` text,
	`ended_at` text,
	`last_synced_at` text,
	`created_at` text NOT NULL
);
