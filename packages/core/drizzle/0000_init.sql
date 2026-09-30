CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`run_id` integer,
	`ts` text NOT NULL,
	`type` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`text` text NOT NULL,
	`data_json` text
);
--> statement-breakpoint
CREATE INDEX `events_job` ON `events` (`job_id`,`id`);--> statement-breakpoint
CREATE TABLE `harness_state` (
	`harness_id` text PRIMARY KEY NOT NULL,
	`installed` integer,
	`authenticated` integer,
	`version` text,
	`billing` text,
	`detail` text,
	`detected_at` text,
	`cooldown_until` text,
	`cooldown_kind` text,
	`cooldown_reason` text,
	`rate_limit_json` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`stage` text NOT NULL,
	`status` text NOT NULL,
	`opportunity_id` integer,
	`payload_json` text,
	`idempotency_key` text NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`max_failures` integer DEFAULT 3 NOT NULL,
	`pinned_harness` text,
	`current_harness` text,
	`available_at` text,
	`blocked_reason` text,
	`heartbeat_at` text,
	`locked_by` text,
	`last_error` text,
	`result_json` text,
	`notified_blocked` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`started_at` text,
	`finished_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_idempotency` ON `jobs` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `jobs_status` ON `jobs` (`status`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`link` text,
	`dedupe_key` text,
	`created_at` text NOT NULL,
	`read_at` text
);
--> statement-breakpoint
CREATE INDEX `notifications_dedupe` ON `notifications` (`dedupe_key`);--> statement-breakpoint
CREATE TABLE `opportunities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`one_liner` text NOT NULL,
	`mechanism_family` text NOT NULL,
	`state` text NOT NULL,
	`state_changed_at` text NOT NULL,
	`parked_from` text,
	`kill_reason` text,
	`scout_job_id` integer,
	`scout_harness` text,
	`scout_model` text,
	`candidate_json` text,
	`verify_json` text,
	`scout_scores_json` text,
	`verified_scores_json` text,
	`overall_score` real,
	`honest_verdict` text,
	`cross_check` integer,
	`duplicate_of` integer,
	`seeded` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `opportunities_slug` ON `opportunities` (`slug`);--> statement-breakpoint
CREATE INDEX `opportunities_state` ON `opportunities` (`state`);--> statement-breakpoint
CREATE TABLE `prompt_versions` (
	`version` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`sha` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`stage` text NOT NULL,
	`attempt` integer NOT NULL,
	`is_repair` integer DEFAULT false NOT NULL,
	`harness_id` text NOT NULL,
	`adapter` text NOT NULL,
	`harness_version` text,
	`model` text,
	`prompt_version` text NOT NULL,
	`workdir` text NOT NULL,
	`output_path` text NOT NULL,
	`status` text NOT NULL,
	`error_kind` text,
	`error_code` text,
	`error_raw` text,
	`retry_at` text,
	`policy_json` text,
	`policy_gaps_json` text,
	`enforced` integer,
	`cross_check` integer,
	`billing` text DEFAULT 'unknown' NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cached_input_tokens` integer,
	`usd` real,
	`turns` integer,
	`duration_ms` integer,
	`pid` integer,
	`output_valid` integer,
	`started_at` text NOT NULL,
	`ended_at` text
);
--> statement-breakpoint
CREATE INDEX `runs_job` ON `runs` (`job_id`);--> statement-breakpoint
CREATE INDEX `runs_harness_started` ON `runs` (`harness_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`opportunity_id` integer NOT NULL,
	`origin` text NOT NULL,
	`url` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`kind` text NOT NULL,
	`claim` text DEFAULT '' NOT NULL,
	`quote` text,
	`claimed_published_at` text,
	`date_precision` text DEFAULT 'day' NOT NULL,
	`http_status` integer,
	`http_error` text,
	`http_final_url` text,
	`page_published_at` text,
	`http_checked_at` text,
	`agent_exists` integer,
	`agent_supports_claim` integer,
	`agent_published_at` text,
	`agent_note` text,
	`agent_quote` text,
	`verified` integer,
	`verified_reason` text,
	`verified_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sources_opportunity` ON `sources` (`opportunity_id`);--> statement-breakpoint
CREATE TABLE `transitions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`opportunity_id` integer NOT NULL,
	`from_state` text,
	`to_state` text NOT NULL,
	`actor_type` text NOT NULL,
	`actor` text NOT NULL,
	`reason` text NOT NULL,
	`job_id` integer,
	`run_id` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `transitions_opportunity` ON `transitions` (`opportunity_id`);