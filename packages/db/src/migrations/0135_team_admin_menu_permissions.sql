ALTER TABLE store_members
  MODIFY member_role enum('owner','admin','member') NOT NULL DEFAULT 'member',
  ADD menu_permissions json DEFAULT NULL;

ALTER TABLE store_invitations
  MODIFY role enum('owner','admin','member') NOT NULL DEFAULT 'member';

-- Rollenvergabe ausschliesslich ueber die stabile Kennung (E-Mail) und auf
-- den betroffenen Store begrenzt. Der frueher hier verwendete Abgleich ueber
-- den frei waehlbaren Anzeigenamen (LOWER(u.name) = 'elvis balic') machte bei
-- einem Neuaufbau auf gefuellter Datenbank jeden gleichnamigen Benutzer zum
-- Inhaber JEDES Stores, in dem er Mitglied ist. Korrigiert 01.12.2026;
-- Migration 0090 setzt denselben Zustand noch einmal ausdruecklich.
UPDATE store_members AS sm
JOIN users AS u ON u.id = sm.user_id
JOIN stores AS s ON s.id = sm.store_id
SET sm.member_role = CASE LOWER(u.email)
  WHEN 'admin@example.invalid' THEN 'admin'
  WHEN 'owner@example.invalid' THEN 'owner'
  ELSE sm.member_role
END
WHERE LOWER(u.email) IN ('admin@example.invalid', 'owner@example.invalid')
  AND s.name = 'Elvis Vermietung';
