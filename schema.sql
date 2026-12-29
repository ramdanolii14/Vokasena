CREATE TABLE IF NOT EXISTS accounts (
  id BYTEA PRIMARY KEY,
  lookup BYTEA UNIQUE NOT NULL,
  profile BYTEA NOT NULL,
  token BYTEA UNIQUE,
  valid_until BIGINT NOT NULL DEFAULT 0,
  banned BIGINT NOT NULL DEFAULT 0,
  sent BIGINT NOT NULL DEFAULT 0,
  traffic BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS challenges (
  lookup BYTEA PRIMARY KEY,
  proof BYTEA NOT NULL,
  expires BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS uploads (
  id BYTEA PRIMARY KEY,
  owner_id BYTEA NOT NULL REFERENCES accounts,
  target BYTEA NOT NULL REFERENCES accounts,
  size BIGINT NOT NULL CHECK (size BETWEEN 1 AND 4000000000),
  parts INTEGER NOT NULL DEFAULT 0,
  sealed INTEGER NOT NULL DEFAULT 0,
  expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS uploads_owner ON uploads(owner_id);
CREATE INDEX IF NOT EXISTS uploads_target ON uploads(target);
CREATE INDEX IF NOT EXISTS uploads_expiry ON uploads(expires);
CREATE TABLE IF NOT EXISTS envelopes (
  seq BIGSERIAL PRIMARY KEY,
  id BYTEA UNIQUE NOT NULL,
  sender BYTEA NOT NULL REFERENCES accounts,
  target BYTEA NOT NULL REFERENCES accounts,
  payload BYTEA,
  media BYTEA UNIQUE,
  kind INTEGER NOT NULL,
  created BIGINT NOT NULL,
  expires BIGINT NOT NULL,
  state INTEGER NOT NULL DEFAULT 0,
  notified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS inbox ON envelopes(target, seq) WHERE state=0;
CREATE INDEX IF NOT EXISTS pending ON envelopes(target, state) WHERE state<2;
CREATE INDEX IF NOT EXISTS receipts ON envelopes(sender, seq) WHERE state>notified;
CREATE INDEX IF NOT EXISTS expiry ON envelopes(expires);
