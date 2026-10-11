CREATE TABLE `idea_feedback` (
	`opportunity_id` integer PRIMARY KEY NOT NULL,
	`verdict` text NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
