CREATE TABLE `idea_reviews` (
	`opportunity_id` integer PRIMARY KEY NOT NULL,
	`decision` text NOT NULL,
	`video_id` integer,
	`note` text NOT NULL,
	`decided_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_videos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`opportunity_id` integer NOT NULL,
	`pitch_id` integer,
	`job_id` integer,
	`run_id` integer,
	`meta_json` text NOT NULL,
	`files_json` text NOT NULL,
	`report_json` text NOT NULL,
	`file` text NOT NULL,
	`poster` text,
	`duration_sec` real NOT NULL,
	`status` text NOT NULL,
	`liked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_videos`("id", "opportunity_id", "pitch_id", "job_id", "run_id", "meta_json", "files_json", "report_json", "file", "poster", "duration_sec", "status", "liked_at", "created_at") SELECT "id", "opportunity_id", "pitch_id", "job_id", "run_id", "meta_json", "files_json", "report_json", "file", "poster", "duration_sec", "status", "liked_at", "created_at" FROM `videos`;--> statement-breakpoint
DROP TABLE `videos`;--> statement-breakpoint
ALTER TABLE `__new_videos` RENAME TO `videos`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `videos_pitch` ON `videos` (`pitch_id`);--> statement-breakpoint
CREATE INDEX `videos_opportunity` ON `videos` (`opportunity_id`);
--> statement-breakpoint
INSERT INTO idea_reviews(opportunity_id, decision, video_id, note, decided_at)
SELECT p.opportunity_id, CASE p.decision WHEN 'interested' THEN 'validated' ELSE 'passed' END,
  (SELECT v.id FROM videos v WHERE v.opportunity_id = p.opportunity_id AND v.status = 'current' ORDER BY v.id DESC LIMIT 1),
  COALESCE(p.decision_note, ''), COALESCE(p.decided_at, p.created_at)
FROM pitches p WHERE p.status = 'current' AND p.decision IN ('interested', 'passed');
--> statement-breakpoint
INSERT OR IGNORE INTO idea_reviews(opportunity_id, decision, note, decided_at)
SELECT opportunity_id, 'validated', 'Continued before reel-first review', MIN(created_at) FROM concepts GROUP BY opportunity_id;
--> statement-breakpoint
UPDATE videos SET status = 'superseded' WHERE status = 'current' AND id NOT IN
  (SELECT id FROM (SELECT v.id, ROW_NUMBER() OVER (PARTITION BY v.opportunity_id ORDER BY
    CASE WHEN EXISTS (SELECT 1 FROM pitches p WHERE p.id = v.pitch_id AND p.status = 'current') THEN 0 ELSE 1 END, v.id DESC) AS position
    FROM videos v WHERE v.status = 'current') WHERE position = 1);
