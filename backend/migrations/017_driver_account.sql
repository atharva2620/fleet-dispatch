ALTER TABLE drivers ADD COLUMN contact text NOT NULL DEFAULT '',
  ADD COLUMN vehicle_type text NOT NULL DEFAULT 'Motorbike',
  ADD COLUMN vehicle_model text NOT NULL DEFAULT '',
  ADD COLUMN vehicle_plate text UNIQUE,
  ADD COLUMN paused boolean NOT NULL DEFAULT false;
UPDATE drivers SET vehicle_plate='MH 12 FD '||(1000+substring(id from 5)::int)::text WHERE id ~ '^drv-[0-9]+$';
ALTER TABLE orders ADD COLUMN delivery_plate text;
UPDATE orders o SET delivery_plate=d.vehicle_plate FROM drivers d WHERE d.id=o.driver_id AND o.status='delivered';
CREATE INDEX driver_orders_history ON orders(driver_id,updated_at DESC) WHERE status='delivered';
CREATE INDEX driver_offer_history ON assignments(driver_id,updated_at DESC);
