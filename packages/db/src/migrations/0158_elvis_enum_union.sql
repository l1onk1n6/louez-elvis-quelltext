-- Elvis: Vereinigung der Enum-Werte von Louez v3.0.0 und Elvis (v2.3.1-elvis.9).
-- Noetig fuer frische Datenbanken, auf denen die eigenen Wanderungen 0131 ff. nach
-- upstream laufen und deren neue Werte wieder entfernen wuerden (0156 activity_type).
-- Auf der Live-Datenbank aendert sie nichts an vorhandenen Zeilen.
ALTER TABLE `reservation_activity` MODIFY COLUMN `activity_type` enum('created','confirmed','rejected','cancelled','picked_up','returned','note_updated','payment_added','payment_updated','payment_received','payment_initiated','payment_failed','payment_expired','deposit_authorized','deposit_captured','deposit_released','deposit_failed','access_link_sent','modified','inspection_departure_started','inspection_departure_completed','inspection_return_started','inspection_return_completed','inspection_damage_detected','inspection_signed','quote_accepted','quote_declined','quote_resent','contract_signed','archived','restored','partial_return','partial_return_cancelled','prepared','preparation_cleared') NOT NULL;
--> statement-breakpoint
ALTER TABLE `payments` MODIFY COLUMN `payment_method` enum('stripe','twint','cash','card','transfer','check','other') NOT NULL;
--> statement-breakpoint
ALTER TABLE `store_members` MODIFY COLUMN `member_role` enum('owner','admin','member') NOT NULL DEFAULT 'member';
--> statement-breakpoint
ALTER TABLE `store_invitations` MODIFY COLUMN `member_role` enum('owner','admin','member') NOT NULL DEFAULT 'member';
--> statement-breakpoint
ALTER TABLE `reservations` MODIFY COLUMN `reservation_status` enum('pending','confirmed','ongoing','completed','cancelled','rejected','quote','declined') NOT NULL DEFAULT 'pending';
