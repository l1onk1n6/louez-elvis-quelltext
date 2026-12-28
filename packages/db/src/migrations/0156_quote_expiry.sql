ALTER TABLE `reservations`
  ADD COLUMN `quote_expires_at` timestamp NULL AFTER `reservation_status`;
--> statement-breakpoint
CREATE INDEX `reservations_quote_expires_idx` ON `reservations` (`store_id`,`reservation_status`,`quote_expires_at`);
--> statement-breakpoint
ALTER TABLE `reservation_activity`
  MODIFY COLUMN `activity_type` enum('created','confirmed','rejected','cancelled','picked_up','returned','note_updated','payment_added','payment_updated','payment_received','payment_initiated','payment_failed','payment_expired','deposit_authorized','deposit_captured','deposit_released','deposit_failed','access_link_sent','modified','inspection_departure_started','inspection_departure_completed','inspection_return_started','inspection_return_completed','inspection_damage_detected','inspection_signed','quote_accepted','quote_declined','quote_resent') NOT NULL;
--> statement-breakpoint
-- Stefans Entscheid 17.12.2026: «Bestehende Angebote ablaufen lassen wie alle anderen.»
-- Ohne diese Zeile blieben Altangebote auf NULL und damit unbegrenzt annehmbar —
-- genau der Zustand, den die Frist abschaffen soll. Gerechnet wird ab Erstellung,
-- weil es fuer Altbestand keinen gesonderten Versandzeitpunkt gibt.
-- Am 17.12.2026 betraf das 2 Angebote, beide vom 14.12.; sie sind damit sofort
-- abgelaufen und lassen sich mit einem Klick neu senden.
UPDATE `reservations`
   SET `quote_expires_at` = `created_at` + INTERVAL 24 HOUR
 WHERE `reservation_status` = 'quote'
   AND `quote_expires_at` IS NULL;
