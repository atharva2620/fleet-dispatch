ALTER TABLE voice_notes
  ADD COLUMN impact jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN reviewed_by text,
  ADD COLUMN recording bytea;
