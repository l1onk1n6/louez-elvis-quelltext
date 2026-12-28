ALTER TABLE `customer_rental_self_service`
  ADD COLUMN `token_encrypted` LONGTEXT NULL AFTER `token_hash`,
  ADD COLUMN `token_iv` VARCHAR(32) NULL AFTER `token_encrypted`,
  ADD COLUMN `preferred_payment_method` ENUM('cash', 'twint', 'transfer') NULL AFTER `terms_accepted_at`,
  ADD COLUMN `regular_rental_price` DECIMAL(10,2) NULL AFTER `preferred_payment_method`,
  ADD COLUMN `agreed_rental_price` DECIMAL(10,2) NULL AFTER `regular_rental_price`,
  ADD COLUMN `custom_price` BOOLEAN NOT NULL DEFAULT FALSE AFTER `agreed_rental_price`,
  ADD COLUMN `price_requires_confirmation` BOOLEAN NOT NULL DEFAULT FALSE AFTER `custom_price`;
