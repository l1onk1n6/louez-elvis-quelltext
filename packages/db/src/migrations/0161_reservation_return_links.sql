-- Elvis (elvis.19, Stefan 28.12.2026): Rueckgabe durch den Kunden per Link.
--
-- «Der Kunde sollte seine Rueckgabe auch selber machen koennen.» Elvis schickt dem
-- Kunden einer laufenden Miete aus der Buchung einen persoenlichen Link; dort erfasst
-- der Kunde das Rueckgabeprotokoll selbst (Stand, Fotos, Schaeden, Unterschrift).
--
-- Gespeichert wird der SHA-256 des Tokens (`token_hash`); `token_encrypted`/`token_iv`
-- halten eine mit AUTH_SECRET verschluesselte Kopie fuer «Link kopieren», wie bei
-- `customer_rental_self_service`. Ein Link gilt einmal (`used_at`), bis `expires_at`
-- und solange er nicht zurueckgezogen ist (`revoked_at`). Je Reservierung hoechstens
-- ein gueltiger Link -- das stellt die Anwendung sicher (ein neuer zieht die alten zurueck).
--
-- Neue Tabelle, keine bestehende Zeile wird angefasst. Rueckweg:
--   DROP TABLE `reservation_return_links`;
CREATE TABLE IF NOT EXISTS `reservation_return_links` (
  `id` varchar(21) NOT NULL,
  `store_id` varchar(21) NOT NULL,
  `reservation_id` varchar(21) NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  `token_encrypted` longtext DEFAULT NULL,
  `token_iv` varchar(32) DEFAULT NULL,
  `expires_at` timestamp NOT NULL,
  `created_by_user_id` varchar(21) DEFAULT NULL,
  `sent_to` varchar(255) DEFAULT NULL,
  `sent_at` timestamp NULL DEFAULT NULL,
  `revoked_at` timestamp NULL DEFAULT NULL,
  `used_at` timestamp NULL DEFAULT NULL,
  `inspection_id` varchar(21) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `reservation_return_links_token_unique` (`token_hash`),
  KEY `reservation_return_links_store_reservation_idx` (`store_id`,`reservation_id`)
);
