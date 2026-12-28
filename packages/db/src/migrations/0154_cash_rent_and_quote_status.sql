ALTER TABLE `reservations`
  MODIFY COLUMN `reservation_status` enum('pending','confirmed','ongoing','completed','cancelled','rejected','quote','declined') NOT NULL DEFAULT 'pending';
--> statement-breakpoint
ALTER TABLE `reservations`
  ADD COLUMN `rent_payment_method` enum('online','cash') NOT NULL DEFAULT 'online' AFTER `stripe_payment_method_id`,
  ADD COLUMN `deposit_payment_method` enum('card','cash') NOT NULL DEFAULT 'card' AFTER `rent_payment_method`;
