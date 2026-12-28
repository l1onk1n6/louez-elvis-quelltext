UPDATE customer_sessions
SET token = CONCAT('sha256:', SHA2(token, 256)), expires_at = LEAST(expires_at, CURRENT_TIMESTAMP)
WHERE token NOT LIKE 'sha256:%';
