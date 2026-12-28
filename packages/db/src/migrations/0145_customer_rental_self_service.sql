CREATE TABLE `customer_rental_self_service` (
  `id` varchar(21) NOT NULL,
  `store_id` varchar(21) NOT NULL,
  `customer_id` varchar(21) NOT NULL,
  `product_id` varchar(21) NOT NULL,
  `reservation_id` varchar(21) DEFAULT NULL,
  `parent_id` varchar(21) DEFAULT NULL,
  `created_by_user_id` varchar(21) NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  `token_expires_at` timestamp NOT NULL,
  `segment_kind` enum('initial','extension') NOT NULL DEFAULT 'initial',
  `start_date` timestamp DEFAULT NULL,
  `end_date` timestamp DEFAULT NULL,
  `locked_dates` tinyint(1) NOT NULL DEFAULT 0,
  `status` enum('awaiting_customer','processing','awaiting_pickup','active','extension_processing','returned','completed','cancelled') NOT NULL DEFAULT 'awaiting_customer',
  `pickup_inspection_id` varchar(21) DEFAULT NULL,
  `return_inspection_id` varchar(21) DEFAULT NULL,
  `collision_reservation_ids` json DEFAULT NULL,
  `electronic_owner_signed_at` timestamp DEFAULT NULL,
  `contract_sha256` varchar(64) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `customer_self_service_store_status_idx` (`store_id`,`status`),
  KEY `customer_self_service_token_idx` (`token_hash`),
  KEY `customer_self_service_reservation_idx` (`reservation_id`),
  KEY `customer_self_service_parent_idx` (`parent_id`)
);
ALTER TABLE `customer_rental_self_service`
  ADD COLUMN `pickup_odometer_km` INT NULL,
  ADD COLUMN `return_odometer_km` INT NULL,
  ADD COLUMN `pickup_signature` LONGTEXT NULL,
  ADD COLUMN `return_signature` LONGTEXT NULL,
  ADD COLUMN `pickup_evidence_encrypted` LONGTEXT NULL,
  ADD COLUMN `pickup_evidence_iv` VARCHAR(32) NULL,
  ADD COLUMN `return_evidence_encrypted` LONGTEXT NULL,
  ADD COLUMN `return_evidence_iv` VARCHAR(32) NULL,
  ADD COLUMN `damage_confirmed_at` TIMESTAMP NULL,
  ADD COLUMN `damage_description` TEXT NULL,
  ADD COLUMN `terms_accepted_at` TIMESTAMP NULL;
ALTER TABLE `customer_rental_self_service`
  ADD COLUMN `return_damage_description` TEXT NULL,
  ADD COLUMN `return_damage_confirmed_at` TIMESTAMP NULL;
ALTER TABLE `customer_rental_self_service`
  ADD COLUMN `child_token_encrypted` LONGTEXT NULL,
  ADD COLUMN `child_token_iv` VARCHAR(32) NULL;
