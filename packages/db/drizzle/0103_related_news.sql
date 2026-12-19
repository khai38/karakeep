CREATE TABLE `ts_related_watches` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `owner_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE cascade,
  `subject_kind` text NOT NULL,
  `subject_id` text NOT NULL,
  `topic_id` integer REFERENCES `ts_topics`(`id`) ON DELETE cascade,
  `saved_source_id` integer REFERENCES `ts_saved_sources`(`id`) ON DELETE cascade,
  `bookmark_id` text REFERENCES `bookmarks`(`id`) ON DELETE cascade,
  `enabled` integer DEFAULT false NOT NULL,
  `frequency_hours` integer DEFAULT 24 NOT NULL,
  `lookback_days` integer DEFAULT 7 NOT NULL,
  `seed_json` text DEFAULT '{}' NOT NULL,
  `seed_updated_at` integer,
  `next_run_at` integer,
  `last_run_at` integer,
  `last_status` text,
  `last_error` text,
  `created_at` integer,
  `updated_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_related_watches_subject_uq` ON `ts_related_watches` (`owner_id`,`subject_kind`,`subject_id`);
--> statement-breakpoint
CREATE INDEX `ts_related_watches_due_idx` ON `ts_related_watches` (`enabled`,`next_run_at`);
--> statement-breakpoint
CREATE INDEX `ts_related_watches_topic_idx` ON `ts_related_watches` (`topic_id`);
--> statement-breakpoint
CREATE INDEX `ts_related_watches_saved_idx` ON `ts_related_watches` (`saved_source_id`);
--> statement-breakpoint
CREATE INDEX `ts_related_watches_bookmark_idx` ON `ts_related_watches` (`bookmark_id`);
--> statement-breakpoint
CREATE TABLE `ts_related_runs` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `watch_id` integer NOT NULL REFERENCES `ts_related_watches`(`id`) ON DELETE cascade,
  `trigger` text NOT NULL,
  `requested_by` text REFERENCES `user`(`id`) ON DELETE set null,
  `status` text DEFAULT 'queued' NOT NULL,
  `query_plan` text DEFAULT '{}' NOT NULL,
  `counts` text DEFAULT '{}' NOT NULL,
  `error` text,
  `created_at` integer,
  `started_at` integer,
  `finished_at` integer
);
--> statement-breakpoint
CREATE INDEX `ts_related_runs_watch_created_idx` ON `ts_related_runs` (`watch_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `ts_related_runs_requested_created_idx` ON `ts_related_runs` (`requested_by`,`created_at`);
--> statement-breakpoint
CREATE TABLE `ts_related_items` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `watch_id` integer NOT NULL REFERENCES `ts_related_watches`(`id`) ON DELETE cascade,
  `run_id` integer REFERENCES `ts_related_runs`(`id`) ON DELETE set null,
  `document_id` integer NOT NULL REFERENCES `ts_documents`(`id`) ON DELETE restrict,
  `snapshot_id` integer NOT NULL REFERENCES `ts_document_snapshots`(`id`) ON DELETE restrict,
  `canonical_url` text NOT NULL,
  `title` text NOT NULL,
  `domain` text NOT NULL,
  `source` text NOT NULL,
  `author` text,
  `published_at` integer,
  `relevance` integer DEFAULT 0 NOT NULL,
  `reason` text NOT NULL,
  `evidence_quote` text,
  `matched_on` text DEFAULT '{}' NOT NULL,
  `content_hash` text NOT NULL,
  `ref_no` integer NOT NULL,
  `status` text DEFAULT 'new' NOT NULL,
  `saved_source_id` integer REFERENCES `ts_saved_sources`(`id`) ON DELETE set null,
  `first_seen_at` integer,
  `created_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_related_items_watch_url_uq` ON `ts_related_items` (`watch_id`,`canonical_url`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_related_items_watch_hash_uq` ON `ts_related_items` (`watch_id`,`content_hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_related_items_watch_ref_uq` ON `ts_related_items` (`watch_id`,`ref_no`);
--> statement-breakpoint
CREATE INDEX `ts_related_items_watch_status_idx` ON `ts_related_items` (`watch_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `ts_related_items_run_idx` ON `ts_related_items` (`run_id`);
--> statement-breakpoint
CREATE TABLE `ts_related_seen_urls` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `watch_id` integer NOT NULL REFERENCES `ts_related_watches`(`id`) ON DELETE cascade,
  `canonical_url` text NOT NULL,
  `content_hash` text,
  `first_seen_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_related_seen_urls_watch_url_uq` ON `ts_related_seen_urls` (`watch_id`,`canonical_url`);
--> statement-breakpoint
CREATE INDEX `ts_related_seen_urls_watch_hash_idx` ON `ts_related_seen_urls` (`watch_id`,`content_hash`);
--> statement-breakpoint
ALTER TABLE `ts_usage` ADD COLUMN `related_watch_id` integer;
--> statement-breakpoint
ALTER TABLE `ts_saved_sources` ADD COLUMN `origin` text;
--> statement-breakpoint
ALTER TABLE `ts_saved_sources` ADD COLUMN `origin_id` integer;
