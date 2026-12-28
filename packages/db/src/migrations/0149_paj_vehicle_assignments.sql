CREATE TABLE paj_vehicle_assignments (
  store_id varchar(21) NOT NULL,
  vehicle_key varchar(40) NOT NULL,
  device_id varchar(32) NOT NULL,
  CONSTRAINT paj_assignment_vehicle_unique UNIQUE (store_id, vehicle_key),
  CONSTRAINT paj_assignment_device_unique UNIQUE (store_id, device_id)
);
--> statement-breakpoint
ALTER TABLE customer_rental_self_service ADD COLUMN return_protocol_pdf longtext, ADD COLUMN return_protocol_filename varchar(255);
--> statement-breakpoint
ALTER TABLE documents ADD COLUMN contract_sealed_at timestamp NULL DEFAULT NULL;
