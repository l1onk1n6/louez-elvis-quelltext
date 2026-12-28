ALTER TABLE `inspection_items` ADD COLUMN `operating_hours` decimal(10,2);--> statement-breakpoint
ALTER TABLE `customer_rental_self_service` ADD COLUMN `pickup_operating_hours` decimal(10,2), ADD COLUMN `return_operating_hours` decimal(10,2);
