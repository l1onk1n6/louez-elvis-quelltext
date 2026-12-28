ALTER TABLE customer_sessions ADD COLUMN reservation_id varchar(21);
--> statement-breakpoint
UPDATE customer_sessions SET expires_at = NOW() WHERE expires_at > NOW();
