CREATE TABLE `inspiration_items` (
	`post_id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`author` text NOT NULL,
	`username` text NOT NULL,
	`posted_at` text,
	`media` text NOT NULL,
	`imported_at` text NOT NULL,
	`saved_at` text,
	`notes` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `inspiration_saved` ON `inspiration_items` (`saved_at`);