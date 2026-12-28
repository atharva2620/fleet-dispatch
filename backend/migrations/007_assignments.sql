ALTER TABLE orders ADD COLUMN IF NOT EXISTS driver_id TEXT REFERENCES drivers(id);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL REFERENCES orders(id),
  driver_id TEXT NOT NULL REFERENCES drivers(id),
  status TEXT NOT NULL CHECK (status IN ('offered', 'accepted', 'rejected', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS assignments_one_active_driver
  ON assignments (driver_id)
  WHERE status IN ('offered', 'accepted');

CREATE UNIQUE INDEX IF NOT EXISTS assignments_one_active_order
  ON assignments (order_id)
  WHERE status IN ('offered', 'accepted');
