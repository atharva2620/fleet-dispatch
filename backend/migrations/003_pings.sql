CREATE TABLE IF NOT EXISTS drivers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS driver_pings (
  id BIGSERIAL PRIMARY KEY,
  driver_id TEXT NOT NULL REFERENCES drivers(id),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  geom GEOGRAPHY(POINT, 4326) NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  seq INTEGER NOT NULL,
  quality TEXT NOT NULL CHECK (quality IN ('good', 'low')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (driver_id, seq)
);

CREATE INDEX IF NOT EXISTS driver_pings_driver_time_idx
  ON driver_pings (driver_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS driver_pings_geom_idx
  ON driver_pings USING GIST (geom);

CREATE TABLE IF NOT EXISTS driver_live (
  driver_id TEXT PRIMARY KEY REFERENCES drivers(id),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  geom GEOGRAPHY(POINT, 4326) NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  seq INTEGER NOT NULL,
  quality TEXT NOT NULL CHECK (quality IN ('good', 'low')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
