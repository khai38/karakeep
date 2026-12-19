CREATE TABLE `ts_analytics_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text,
	`event` text NOT NULL,
	`props` text DEFAULT '{}' NOT NULL,
	`created_at` integer
);
--> statement-breakpoint
CREATE INDEX `ts_analytics_events_event_created_idx` ON `ts_analytics_events` (`event`,`created_at`);--> statement-breakpoint
CREATE INDEX `ts_analytics_events_created_idx` ON `ts_analytics_events` (`created_at`);--> statement-breakpoint
CREATE INDEX `ts_analytics_events_user_created_idx` ON `ts_analytics_events` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ts_annotations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_id` text NOT NULL,
	`saved_source_id` integer,
	`document_id` integer NOT NULL,
	`snapshot_id` integer NOT NULL,
	`kind` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`quote` text,
	`char_start` integer,
	`char_end` integer,
	`search_norm` text DEFAULT '' NOT NULL,
	`created_at` integer,
	`updated_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`saved_source_id`) REFERENCES `ts_saved_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `ts_documents`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`snapshot_id`) REFERENCES `ts_document_snapshots`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `ts_annotations_owner_doc_idx` ON `ts_annotations` (`owner_id`,`document_id`);--> statement-breakpoint
CREATE INDEX `ts_annotations_saved_source_idx` ON `ts_annotations` (`saved_source_id`);--> statement-breakpoint
CREATE TABLE `ts_app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer,
	`updated_by` text,
	FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `ts_audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_user_id` text,
	`action` text NOT NULL,
	`resource_type` text NOT NULL,
	`resource_id` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`request_id` text,
	`created_at` integer
);
--> statement-breakpoint
CREATE INDEX `ts_audit_logs_created_idx` ON `ts_audit_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `ts_document_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`document_id` integer NOT NULL,
	`version` integer NOT NULL,
	`content_hash` text NOT NULL,
	`url` text NOT NULL,
	`source` text NOT NULL,
	`domain` text NOT NULL,
	`title` text NOT NULL,
	`author` text,
	`published_at` integer,
	`published_date_only` integer DEFAULT false NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`full_text` integer DEFAULT false NOT NULL,
	`fetched_at` integer NOT NULL,
	`created_at` integer,
	FOREIGN KEY (`document_id`) REFERENCES `ts_documents`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `ts_snapshots_document_idx` ON `ts_document_snapshots` (`document_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ts_snapshots_doc_hash_uq` ON `ts_document_snapshots` (`document_id`,`content_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `ts_snapshots_doc_version_uq` ON `ts_document_snapshots` (`document_id`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `ts_snapshots_id_doc_uq` ON `ts_document_snapshots` (`id`,`document_id`);--> statement-breakpoint
CREATE TABLE `ts_documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`canonical_url` text NOT NULL,
	`url` text NOT NULL,
	`source` text NOT NULL,
	`domain` text NOT NULL,
	`title` text NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`published_at` integer,
	`published_date_only` integer DEFAULT false NOT NULL,
	`author` text,
	`content_hash` text NOT NULL,
	`full_text` integer DEFAULT false NOT NULL,
	`etag` text,
	`last_modified` text,
	`fetched_at` integer NOT NULL,
	`search_norm` text DEFAULT '' NOT NULL,
	`created_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_documents_canonical_url_unique` ON `ts_documents` (`canonical_url`);--> statement-breakpoint
CREATE INDEX `ts_documents_domain_idx` ON `ts_documents` (`domain`);--> statement-breakpoint
CREATE INDEX `ts_documents_content_hash_idx` ON `ts_documents` (`content_hash`);--> statement-breakpoint
CREATE TABLE `ts_domain_blocks` (
	`domain` text PRIMARY KEY NOT NULL,
	`created_at` integer
);
--> statement-breakpoint
CREATE TABLE `ts_extraction_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`content_hash` text NOT NULL,
	`prompt_version` text NOT NULL,
	`model` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`updated_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_extraction_attempts_uq` ON `ts_extraction_attempts` (`content_hash`,`prompt_version`,`model`);--> statement-breakpoint
CREATE TABLE `ts_extractions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`content_hash` text NOT NULL,
	`prompt_version` text NOT NULL,
	`model` text NOT NULL,
	`claims` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_extractions_cache_uq` ON `ts_extractions` (`content_hash`,`prompt_version`,`model`);--> statement-breakpoint
CREATE TABLE `ts_input_archives` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`topic_id` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`input_url` text NOT NULL,
	`url` text NOT NULL,
	`platform` text,
	`kind` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`error` text,
	`title` text,
	`author` text,
	`published_at` integer,
	`text` text DEFAULT '' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_at` integer,
	FOREIGN KEY (`topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ts_input_archives_topic_idx` ON `ts_input_archives` (`topic_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ts_input_archives_topic_pos_uq` ON `ts_input_archives` (`topic_id`,`position`);--> statement-breakpoint
CREATE TABLE `ts_model_prices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`model` text NOT NULL,
	`input_usd_per_1m` real DEFAULT 0 NOT NULL,
	`output_usd_per_1m` real DEFAULT 0 NOT NULL,
	`updated_at` integer,
	`updated_by` text,
	FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_model_prices_model_unique` ON `ts_model_prices` (`model`);--> statement-breakpoint
CREATE TABLE `ts_notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`topic_id` integer,
	`scan_id` integer,
	`kind` text NOT NULL,
	`payload` text DEFAULT '{}' NOT NULL,
	`dedupe_key` text,
	`read_at` integer,
	`created_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scan_id`) REFERENCES `ts_scans`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_notifications_user_dedupe_uq` ON `ts_notifications` (`user_id`,`dedupe_key`) WHERE "ts_notifications"."dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX `ts_notifications_user_read_created_idx` ON `ts_notifications` (`user_id`,`read_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `ts_saved_sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_id` text NOT NULL,
	`document_id` integer NOT NULL,
	`snapshot_id` integer NOT NULL,
	`shared_topic_id` integer,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer,
	`updated_at` integer,
	`deleted_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `ts_documents`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`snapshot_id`) REFERENCES `ts_document_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`shared_topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_saved_sources_owner_doc_active_uq` ON `ts_saved_sources` (`owner_id`,`document_id`) WHERE "ts_saved_sources"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `ts_saved_sources_owner_deleted_idx` ON `ts_saved_sources` (`owner_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `ts_saved_sources_shared_topic_idx` ON `ts_saved_sources` (`shared_topic_id`);--> statement-breakpoint
CREATE TABLE `ts_scan_documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scan_id` integer NOT NULL,
	`document_id` integer NOT NULL,
	`relevance` integer DEFAULT 0 NOT NULL,
	`read_full` integer DEFAULT false NOT NULL,
	`content_hash` text NOT NULL,
	`change_kind` text DEFAULT 'new' NOT NULL,
	`date_verified` integer DEFAULT false NOT NULL,
	`snapshot_id` integer,
	FOREIGN KEY (`scan_id`) REFERENCES `ts_scans`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `ts_documents`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`snapshot_id`) REFERENCES `ts_document_snapshots`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `ts_scan_documents_snapshot_idx` ON `ts_scan_documents` (`snapshot_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ts_scan_documents_scan_doc_uq` ON `ts_scan_documents` (`scan_id`,`document_id`);--> statement-breakpoint
CREATE TABLE `ts_scans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`topic_id` integer NOT NULL,
	`trigger` text NOT NULL,
	`requested_by` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`progress` text DEFAULT '{}' NOT NULL,
	`counts` text DEFAULT '{}' NOT NULL,
	`error` text,
	`created_at` integer,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requested_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `ts_scans_topic_status_idx` ON `ts_scans` (`topic_id`,`status`);--> statement-breakpoint
CREATE INDEX `ts_scans_requested_created_idx` ON `ts_scans` (`requested_by`,`created_at`);--> statement-breakpoint
CREATE TABLE `ts_source_configs` (
	`name` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`config` text DEFAULT '{}' NOT NULL,
	`updated_at` integer
);
--> statement-breakpoint
CREATE TABLE `ts_source_prices` (
	`source` text PRIMARY KEY NOT NULL,
	`unit_cost_usd` real DEFAULT 0 NOT NULL,
	`updated_at` integer,
	`updated_by` text,
	FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `ts_summaries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scan_id` integer NOT NULL,
	`format` text NOT NULL,
	`content` text NOT NULL,
	`verify_report` text DEFAULT '{}' NOT NULL,
	`model` text NOT NULL,
	`created_by` text,
	`search_norm` text DEFAULT '' NOT NULL,
	`created_at` integer,
	FOREIGN KEY (`scan_id`) REFERENCES `ts_scans`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_summaries_scan_format_uq` ON `ts_summaries` (`scan_id`,`format`);--> statement-breakpoint
CREATE TABLE `ts_topic_documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`topic_id` integer NOT NULL,
	`document_id` integer NOT NULL,
	`ref_no` integer NOT NULL,
	`created_at` integer,
	FOREIGN KEY (`topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `ts_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_topic_documents_topic_ref_uq` ON `ts_topic_documents` (`topic_id`,`ref_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `ts_topic_documents_topic_doc_uq` ON `ts_topic_documents` (`topic_id`,`document_id`);--> statement-breakpoint
CREATE TABLE `ts_topic_seen_urls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`topic_id` integer NOT NULL,
	`canonical_url` text NOT NULL,
	`created_at` integer,
	FOREIGN KEY (`topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ts_topic_seen_urls_topic_url_uq` ON `ts_topic_seen_urls` (`topic_id`,`canonical_url`);--> statement-breakpoint
CREATE TABLE `ts_topic_shares` (
	`topic_id` integer NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer,
	PRIMARY KEY(`topic_id`, `user_id`),
	FOREIGN KEY (`topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ts_topic_shares_user_idx` ON `ts_topic_shares` (`user_id`);--> statement-breakpoint
CREATE TABLE `ts_topic_views` (
	`user_id` text NOT NULL,
	`topic_id` integer NOT NULL,
	`last_seen_scan_id` integer,
	`updated_at` integer,
	PRIMARY KEY(`user_id`, `topic_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`topic_id`) REFERENCES `ts_topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`last_seen_scan_id`) REFERENCES `ts_scans`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `ts_topics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`raw_input` text,
	`brief` text DEFAULT '{}' NOT NULL,
	`queries` text DEFAULT '[]' NOT NULL,
	`time_window` text DEFAULT '7d' NOT NULL,
	`mode` text DEFAULT 'once' NOT NULL,
	`frequency_hours` integer,
	`watch_until` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`next_scan_at` integer,
	`last_youtube_scan_at` integer,
	`search_norm` text DEFAULT '' NOT NULL,
	`created_at` integer,
	`updated_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ts_topics_owner_idx` ON `ts_topics` (`owner_id`);--> statement-breakpoint
CREATE INDEX `ts_topics_status_next_idx` ON `ts_topics` (`status`,`next_scan_at`);--> statement-breakpoint
CREATE TABLE `ts_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`provider` text NOT NULL,
	`model` text,
	`step` text NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cached_tokens` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`user_id` text,
	`topic_id` integer,
	`scan_id` integer,
	`created_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `ts_usage_created_idx` ON `ts_usage` (`created_at`);--> statement-breakpoint
CREATE INDEX `ts_usage_scan_idx` ON `ts_usage` (`scan_id`);--> statement-breakpoint
CREATE TABLE `ts_user_quotas` (
	`user_id` text PRIMARY KEY NOT NULL,
	`max_watched` integer DEFAULT 30 NOT NULL,
	`manual_per_day` integer DEFAULT 30 NOT NULL,
	`min_frequency_hours` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `ts_youtube_channels` (
	`channel_id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`created_at` integer
);
--> statement-breakpoint
CREATE TRIGGER `ts_document_snapshots_no_update` BEFORE UPDATE ON `ts_document_snapshots` BEGIN SELECT RAISE(ABORT, 'ts_document_snapshots rows are immutable'); END
--> statement-breakpoint
CREATE TRIGGER `ts_document_snapshots_no_delete` BEFORE DELETE ON `ts_document_snapshots` BEGIN SELECT RAISE(ABORT, 'ts_document_snapshots rows are immutable'); END
--> statement-breakpoint
CREATE TRIGGER `ts_audit_logs_no_update` BEFORE UPDATE ON `ts_audit_logs` BEGIN SELECT RAISE(ABORT, 'ts_audit_logs rows are append-only'); END
--> statement-breakpoint
CREATE TRIGGER `ts_audit_logs_no_delete` BEFORE DELETE ON `ts_audit_logs` BEGIN SELECT RAISE(ABORT, 'ts_audit_logs rows are append-only'); END
--> statement-breakpoint
CREATE VIRTUAL TABLE `ts_documents_fts` USING fts5(search_norm, content='ts_documents', content_rowid='id', tokenize='unicode61 remove_diacritics 2')
--> statement-breakpoint
CREATE TRIGGER `ts_documents_fts_ai` AFTER INSERT ON `ts_documents` BEGIN INSERT INTO `ts_documents_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_documents_fts_ad` AFTER DELETE ON `ts_documents` BEGIN INSERT INTO `ts_documents_fts`(`ts_documents_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_documents_fts_au` AFTER UPDATE OF search_norm ON `ts_documents` BEGIN INSERT INTO `ts_documents_fts`(`ts_documents_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); INSERT INTO `ts_documents_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
--> statement-breakpoint
CREATE VIRTUAL TABLE `ts_topics_fts` USING fts5(search_norm, content='ts_topics', content_rowid='id', tokenize='unicode61 remove_diacritics 2')
--> statement-breakpoint
CREATE TRIGGER `ts_topics_fts_ai` AFTER INSERT ON `ts_topics` BEGIN INSERT INTO `ts_topics_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_topics_fts_ad` AFTER DELETE ON `ts_topics` BEGIN INSERT INTO `ts_topics_fts`(`ts_topics_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_topics_fts_au` AFTER UPDATE OF search_norm ON `ts_topics` BEGIN INSERT INTO `ts_topics_fts`(`ts_topics_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); INSERT INTO `ts_topics_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
--> statement-breakpoint
CREATE VIRTUAL TABLE `ts_summaries_fts` USING fts5(search_norm, content='ts_summaries', content_rowid='id', tokenize='unicode61 remove_diacritics 2')
--> statement-breakpoint
CREATE TRIGGER `ts_summaries_fts_ai` AFTER INSERT ON `ts_summaries` BEGIN INSERT INTO `ts_summaries_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_summaries_fts_ad` AFTER DELETE ON `ts_summaries` BEGIN INSERT INTO `ts_summaries_fts`(`ts_summaries_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_summaries_fts_au` AFTER UPDATE OF search_norm ON `ts_summaries` BEGIN INSERT INTO `ts_summaries_fts`(`ts_summaries_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); INSERT INTO `ts_summaries_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
--> statement-breakpoint
CREATE VIRTUAL TABLE `ts_annotations_fts` USING fts5(search_norm, content='ts_annotations', content_rowid='id', tokenize='unicode61 remove_diacritics 2')
--> statement-breakpoint
CREATE TRIGGER `ts_annotations_fts_ai` AFTER INSERT ON `ts_annotations` BEGIN INSERT INTO `ts_annotations_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_annotations_fts_ad` AFTER DELETE ON `ts_annotations` BEGIN INSERT INTO `ts_annotations_fts`(`ts_annotations_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); END
--> statement-breakpoint
CREATE TRIGGER `ts_annotations_fts_au` AFTER UPDATE OF search_norm ON `ts_annotations` BEGIN INSERT INTO `ts_annotations_fts`(`ts_annotations_fts`, rowid, search_norm) VALUES ('delete', old.id, old.search_norm); INSERT INTO `ts_annotations_fts`(rowid, search_norm) VALUES (new.id, new.search_norm); END
