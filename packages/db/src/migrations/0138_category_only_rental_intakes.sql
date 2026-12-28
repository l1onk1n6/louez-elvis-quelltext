ALTER TABLE quick_rental_requests
  MODIFY COLUMN product_id varchar(21) NULL,
  ADD COLUMN vehicle_category varchar(100) NULL AFTER product_id;

UPDATE quick_rental_requests q
LEFT JOIN products p ON p.id = q.product_id
LEFT JOIN categories c ON c.id = p.category_id
SET q.vehicle_category = COALESCE(c.name, p.name)
WHERE q.vehicle_category IS NULL;
