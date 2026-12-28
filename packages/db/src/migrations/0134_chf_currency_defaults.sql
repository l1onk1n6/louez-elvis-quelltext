ALTER TABLE payments MODIFY COLUMN currency varchar(3) NULL DEFAULT 'CHF';--> statement-breakpoint
ALTER TABLE payment_requests MODIFY COLUMN currency varchar(3) NOT NULL DEFAULT 'CHF';
