-- Historical trials have no contemporaneous fingerprint. Never infer one from a later checkout.
ALTER TABLE verification_launches ADD COLUMN runtime_hash text
  CHECK (runtime_hash IS NULL OR runtime_hash ~ '^[0-9a-f]{64}$');
