ALTER TABLE `payments`
  MODIFY COLUMN `payment_method`
  ENUM('stripe', 'twint', 'cash', 'card', 'transfer', 'check', 'other')
  NOT NULL;
