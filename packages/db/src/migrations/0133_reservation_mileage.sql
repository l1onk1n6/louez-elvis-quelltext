ALTER TABLE `reservations` ADD COLUMN `daily_mileage_allowance_km` int NOT NULL DEFAULT 100;--> statement-breakpoint
ALTER TABLE `reservations` ADD COLUMN `mileage_rate_per_km` decimal(5,2) NOT NULL DEFAULT 0.30;--> statement-breakpoint
ALTER TABLE `inspections` ADD COLUMN `odometer_km` int NULL;--> statement-breakpoint
ALTER TABLE `inspections` ADD COLUMN `excess_km` int NULL;--> statement-breakpoint
ALTER TABLE `inspections` ADD COLUMN `mileage_charge_amount` decimal(10,2) NULL;
