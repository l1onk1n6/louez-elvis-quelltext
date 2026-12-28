-- Herkunft einer Reservierung, getrennt von `source`.
--
-- `source` nennt die anlegende Funktion ("manual" aus dem Dashboard, "online"
-- aus der oeffentlichen Kasse, "marketplace" aus der Buchungs-API). Das ist
-- keine Aussage darueber, woher der Kunde kam: in der Liste stand darum
-- "Marktplatz" fuer Buchungen, die nie ueber einen Marktplatz liefen.
--
-- `origin` traegt die echte Herkunft ("website", "team", "api"),
-- `origin_detail` die Stelle dahinter (Benutzername, Verkaufskanal/Referrer,
-- Partnername). Beide bleiben NULL fuer Altbestand; die Anzeige faellt dort
-- unveraendert auf `source` zurueck. `source` wird NICHT angefasst, weil
-- mehrere Abfragen in packages/api darauf filtern.
ALTER TABLE `reservations`
  ADD COLUMN `origin` varchar(40) NULL AFTER `source`,
  ADD COLUMN `origin_detail` varchar(255) NULL AFTER `origin`;
