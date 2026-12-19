-- An example domain table, so the audit, permission and encryption code has something to act on. Replace
-- it with your app's tables.
--
-- `email_enc` is encrypted (src/lib/crypto/fields.ts) and `email_index` is its blind index: a keyed hash
-- of the normalised value, so a duplicate can be found without decrypting anything.

CREATE TABLE IF NOT EXISTS records (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  email_enc   TEXT,
  email_index TEXT UNIQUE,
  status      TEXT NOT NULL DEFAULT 'draft', -- draft | approved
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  config_pack_sha256 TEXT                    -- the pack this record was approved under
);
