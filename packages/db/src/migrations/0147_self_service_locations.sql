ALTER TABLE `customer_rental_self_service`
  ADD COLUMN `pickup_address` TEXT NULL AFTER `return_odometer_km`,
  ADD COLUMN `pickup_latitude` DECIMAL(10,7) NULL AFTER `pickup_address`,
  ADD COLUMN `pickup_longitude` DECIMAL(10,7) NULL AFTER `pickup_latitude`,
  ADD COLUMN `return_address` TEXT NULL AFTER `pickup_longitude`,
  ADD COLUMN `return_latitude` DECIMAL(10,7) NULL AFTER `return_address`,
  ADD COLUMN `return_longitude` DECIMAL(10,7) NULL AFTER `return_latitude`;
