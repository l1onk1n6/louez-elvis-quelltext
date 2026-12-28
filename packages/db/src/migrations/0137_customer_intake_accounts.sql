ALTER TABLE `customers`
  ADD COLUMN `birth_date` date NULL;

ALTER TABLE `quick_rental_requests`
  ADD COLUMN `customer_intake_token_hash` varchar(64) NULL,
  ADD COLUMN `customer_intake_token_expires_at` timestamp NULL,
  ADD COLUMN `customer_intake_submitted_at` timestamp NULL,
  ADD KEY `quick_rental_requests_intake_token_idx` (`customer_intake_token_hash`);

CREATE TABLE `customer_password_credentials` (
  `id` varchar(21) NOT NULL,
  `store_id` varchar(21) NOT NULL,
  `customer_id` varchar(21) NOT NULL,
  `password_hash` varchar(256) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `customer_password_credentials_id` PRIMARY KEY (`id`),
  CONSTRAINT `customer_password_credentials_customer_unique` UNIQUE (`customer_id`),
  KEY `customer_password_credentials_store_idx` (`store_id`)
);

CREATE TABLE `customer_intake_documents` (
  `id` varchar(21) NOT NULL,
  `store_id` varchar(21) NOT NULL,
  `customer_id` varchar(21) NOT NULL,
  `quick_rental_request_id` varchar(21) NOT NULL,
  `front_encrypted` longtext NOT NULL,
  `front_iv` varchar(32) NOT NULL,
  `front_type` varchar(64) NOT NULL,
  `back_encrypted` longtext NOT NULL,
  `back_iv` varchar(32) NOT NULL,
  `back_type` varchar(64) NOT NULL,
  `delete_after` timestamp NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `customer_intake_documents_id` PRIMARY KEY (`id`),
  CONSTRAINT `customer_intake_documents_request_unique` UNIQUE (`quick_rental_request_id`),
  KEY `customer_intake_documents_retention_idx` (`delete_after`),
  KEY `customer_intake_documents_store_customer_idx` (`store_id`, `customer_id`)
);
