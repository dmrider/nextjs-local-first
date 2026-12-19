-- Sign-in lockout (src/lib/auth/lockout.ts): 5 failed attempts in 15 minutes lock for 15 minutes.
--
-- Keyed by a keyed hash of the username, not the username: people sometimes type their password into the
-- username field, and an unknown username must lock exactly like a real one so the lockout cannot be used
-- to find out which usernames exist. Times are Unix milliseconds. These rows are working state, not a
-- record: they are deleted as they expire. The record is the audit log.

CREATE TABLE IF NOT EXISTS login_failures (
  key       TEXT NOT NULL,
  failed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_failures_key ON login_failures(key, failed_at);

CREATE TABLE IF NOT EXISTS login_locks (
  key          TEXT PRIMARY KEY,
  locked_until INTEGER NOT NULL
);
