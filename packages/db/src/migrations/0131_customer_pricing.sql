ALTER TABLE `customers`
  ADD COLUMN `customer_group` varchar(100) NULL,
  ADD COLUMN `group_discount_percent` decimal(5,2) NULL,
  ADD COLUMN `product_price_overrides` json NULL;
