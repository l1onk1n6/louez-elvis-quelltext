CREATE TABLE quick_rental_requests (
  id varchar(21) NOT NULL PRIMARY KEY,
  store_id varchar(21) NOT NULL,
  customer_id varchar(21) NOT NULL,
  product_id varchar(21) NOT NULL,
  created_by_user_id varchar(21) NOT NULL,
  start_date timestamp NOT NULL,
  end_date timestamp NOT NULL,
  status enum('active','converted','cancelled') NOT NULL DEFAULT 'active',
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY quick_rental_requests_store_idx (store_id, status),
  KEY quick_rental_requests_product_period_idx (store_id, product_id, start_date, end_date),
  KEY quick_rental_requests_customer_idx (customer_id)
);
