-- Existing accounts have no expiry. Only server-created demo sessions set this field.
ALTER TABLE users ADD COLUMN demo_expires_at TIMESTAMPTZ;
CREATE INDEX users_demo_expiry_idx ON users (demo_expires_at) WHERE demo_expires_at IS NOT NULL;
