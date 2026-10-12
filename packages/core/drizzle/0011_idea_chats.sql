CREATE TABLE `idea_chat_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`chat_id` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`job_id` integer,
	`harness` text,
	`model` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `idea_chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idea_chat_messages_chat` ON `idea_chat_messages` (`chat_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idea_chat_messages_job_role` ON `idea_chat_messages` (`job_id`,`role`);--> statement-breakpoint
CREATE TABLE `idea_chats` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`opportunity_id` integer NOT NULL,
	`title` text NOT NULL,
	`harness` text NOT NULL,
	`model` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idea_chats_opportunity` ON `idea_chats` (`opportunity_id`);