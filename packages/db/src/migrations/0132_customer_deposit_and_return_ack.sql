ALTER TABLE `customers` ADD COLUMN `deposit_amount_override` decimal(10,2) NULL;--> statement-breakpoint
ALTER TABLE `reservations` ADD COLUMN `deposit_return_confirmed_at` timestamp NULL;
