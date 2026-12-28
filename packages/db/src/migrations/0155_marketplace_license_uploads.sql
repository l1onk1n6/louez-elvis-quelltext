CREATE TABLE `marketplace_license_uploads` (
	`id` varchar(21) NOT NULL,
	`store_id` varchar(21) NOT NULL,
	`booking_attempt_id` varchar(36) NOT NULL,
	`quote_token_hash` varchar(64) NOT NULL,
	`reservation_id` varchar(21),
	`front_encrypted` longtext NOT NULL,
	`front_iv` varchar(32) NOT NULL,
	`front_type` varchar(64) NOT NULL,
	`back_encrypted` longtext NOT NULL,
	`back_iv` varchar(32) NOT NULL,
	`back_type` varchar(64) NOT NULL,
	`delete_after` timestamp NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `marketplace_license_uploads_id` PRIMARY KEY(`id`),
	CONSTRAINT `marketplace_license_uploads_booking_attempt_id_unique` UNIQUE(`booking_attempt_id`)
);
--> statement-breakpoint
CREATE INDEX `marketplace_license_uploads_store_idx` ON `marketplace_license_uploads` (`store_id`);--> statement-breakpoint
CREATE INDEX `marketplace_license_uploads_reservation_idx` ON `marketplace_license_uploads` (`reservation_id`);--> statement-breakpoint
CREATE INDEX `marketplace_license_uploads_retention_idx` ON `marketplace_license_uploads` (`delete_after`);
