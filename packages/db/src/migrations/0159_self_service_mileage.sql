-- Inklusive Kilometer einer Selbstmiete (Stammkundenmiete).
--
-- Bisher bekam die Reservierung, die beim Abholen aus dem Kundenlink entsteht,
-- immer die Vorgabe der Fahrzeugkategorie (100 km je Miettag bzw. unbegrenzt
-- fuer Anhaenger). Was mit dem Kunden abgemacht war, liess sich nicht angeben.
--
-- Die Spalte haelt die beim Erstellen des Links festgelegten Freikilometer je
-- Miettag, in derselben Schreibweise wie `reservations.daily_mileage_allowance_km`:
-- 0 heisst unbegrenzt. NULL = Altbestand oder nicht angegeben; dann gilt
-- unveraendert die Fahrzeugvorgabe.
ALTER TABLE `customer_rental_self_service`
  ADD COLUMN `daily_mileage_allowance_km` int NULL AFTER `custom_price`;
