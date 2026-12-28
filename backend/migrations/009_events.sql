CREATE TABLE IF NOT EXISTS events (
  seq BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('order', 'assignment', 'driver')),
  entity_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS events_entity_idx
  ON events (entity_type, entity_id, seq);

CREATE INDEX IF NOT EXISTS events_kind_idx
  ON events (kind, seq);
