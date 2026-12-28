UPDATE store_members AS sm
JOIN users AS u ON u.id = sm.user_id
JOIN stores AS s ON s.id = sm.store_id
SET sm.member_role = CASE LOWER(u.email)
  WHEN 'admin@example.invalid' THEN 'admin'
  WHEN 'owner@example.invalid' THEN 'owner'
  ELSE sm.member_role
END,
sm.updated_at = CURRENT_TIMESTAMP
WHERE LOWER(u.email) IN ('admin@example.invalid', 'owner@example.invalid')
  AND s.name = 'Elvis Vermietung';
