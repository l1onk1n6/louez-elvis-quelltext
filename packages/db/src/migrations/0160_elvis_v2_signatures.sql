-- Elvis (vor Livegang, Stefan 23.12.2026): in v2 unterschriebene Vertraege gelten in v3 als
-- unterschrieben.
--
-- v2 (elvis.13) hat einen Vertrag beim Bestaetigen bzw. Bezahlen automatisch validiert und dabei
-- `signed_at` geschrieben (Verlaufseintrag kind=automatic_contract_validation, ohne signature_ip).
-- Die Upstream-Wanderung 0090 verschiebt diesen Zeitpunkt nach `contract_validated_at` und leert
-- `signed_at` (ausser Shop-Buchungen); 0091 vergibt `signature_method` nur noch an Buchungen mit
-- `signed_at`. Damit galten die Altbuchungen in v3 als «Kunde hat nicht unterschrieben», und die
-- Abhol-Erinnerung bat um eine Unterschrift.
--
-- Diese Wanderung stellt den v2-Stand wieder her: `signed_at` = der von 0090 verschobene Zeitpunkt,
-- `signature_method` nach der Regel von 0091. Getroffen werden genau die Zeilen, die 0090 geleert
-- hat: validiert, ohne Unterschrift, ohne signature_ip, mit dem v2-Verlaufseintrag. Auf Live laufen
-- 0090, 0091 und diese im selben Start; v3 selbst schreibt seit 0090 bei der Validierung kein
-- `signed_at`, eine spaetere v3-Validierung ist hier also nicht dabei.
--
-- Rueckweg (falls je noetig):
--   UPDATE reservations SET signed_at = NULL, signature_method = NULL
--   WHERE signed_at = contract_validated_at AND signature_ip IS NULL AND source <> 'online';
UPDATE `reservations` AS `reservation`
INNER JOIN (
  SELECT DISTINCT `reservation_id`
  FROM `reservation_activity`
  WHERE JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.kind')) = 'automatic_contract_validation'
) AS `validated` ON `validated`.`reservation_id` = `reservation`.`id`
SET `reservation`.`signed_at` = `reservation`.`contract_validated_at`,
  `reservation`.`signature_method` = IF(`reservation`.`source` = 'online', 'checkout', 'account')
WHERE `reservation`.`signed_at` IS NULL
  AND `reservation`.`contract_validated_at` IS NOT NULL
  AND `reservation`.`signature_ip` IS NULL
  AND `reservation`.`signature_method` IS NULL;
