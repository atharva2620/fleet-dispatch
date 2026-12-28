CREATE TABLE IF NOT EXISTS voice_notes (
  id TEXT PRIMARY KEY,
  driver_id TEXT NOT NULL REFERENCES drivers(id),
  audio_bytes INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  transcript TEXT NOT NULL,
  note_type TEXT NOT NULL,
  location TEXT NOT NULL,
  delay_minutes INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('audio', 'typed-backup')),
  affected_order_ids TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS voice_notes_created_idx ON voice_notes (created_at DESC);
