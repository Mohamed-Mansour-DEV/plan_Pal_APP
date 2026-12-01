CREATE TABLE app_metadata (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_metadata_key_length CHECK (char_length(key) BETWEEN 1 AND 100)
);
