ALTER TABLE quick_rental_requests
  ADD COLUMN reservation_id varchar(21) NULL AFTER vehicle_category,
  ADD KEY quick_rental_requests_reservation_idx (reservation_id);
