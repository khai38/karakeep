ALTER TABLE `bookmarks` ADD COLUMN `visibility` text DEFAULT 'private' NOT NULL;
--> statement-breakpoint
ALTER TABLE `bookmarks` ADD COLUMN `communityHiddenAt` integer;
--> statement-breakpoint
ALTER TABLE `bookmarks` ADD COLUMN `communityHiddenBy` text REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `bookmarks` ADD COLUMN `communityHiddenReason` text;
--> statement-breakpoint
ALTER TABLE `ts_saved_sources` ADD COLUMN `visibility` text DEFAULT 'private' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ts_saved_sources` ADD COLUMN `community_hidden_at` integer;
--> statement-breakpoint
ALTER TABLE `ts_saved_sources` ADD COLUMN `community_hidden_by` text REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `ts_saved_sources` ADD COLUMN `community_hidden_reason` text;
--> statement-breakpoint
ALTER TABLE `ts_topics` ADD COLUMN `visibility` text DEFAULT 'private' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ts_topics` ADD COLUMN `community_hidden_at` integer;
--> statement-breakpoint
ALTER TABLE `ts_topics` ADD COLUMN `community_hidden_by` text REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `ts_topics` ADD COLUMN `community_hidden_reason` text;
--> statement-breakpoint
CREATE INDEX `bookmarks_visibility_lastSavedAt_id_idx` ON `bookmarks` (`visibility`,`lastSavedAt`,`id`);
--> statement-breakpoint
CREATE INDEX `bookmarks_visibility_userId_lastSavedAt_id_idx` ON `bookmarks` (`visibility`,`userId`,`lastSavedAt`,`id`);
--> statement-breakpoint
CREATE INDEX `ts_saved_sources_visibility_idx` ON `ts_saved_sources` (`visibility`,`community_hidden_at`,`created_at`);
--> statement-breakpoint
CREATE INDEX `ts_topics_visibility_idx` ON `ts_topics` (`visibility`,`community_hidden_at`,`created_at`);
