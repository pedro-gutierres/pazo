ALTER TABLE conversations ADD COLUMN returning_customer INTEGER NOT NULL DEFAULT 0
  CHECK (returning_customer IN (0, 1));
