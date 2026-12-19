CREATE TABLE `ts_rate_limits` (
	`user_id` text NOT NULL,
	`action` text NOT NULL,
	`bucket` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `action`, `bucket`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ts_rate_limits_bucket_idx` ON `ts_rate_limits` (`bucket`);
