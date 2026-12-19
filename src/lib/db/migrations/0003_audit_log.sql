-- The permanent audit log. One row per change, sign-in attempt or other event worth answering "who did
-- what, and when" about. Written only by recordAudit() (src/lib/audit/audit.ts).
--
-- Rows are append-only. The two triggers below make the database itself refuse UPDATE and DELETE, so an
-- application bug cannot alter or remove an entry. That protects against the app, not against someone
-- with the file: they can drop the triggers. The hash chain (`prev_hash`, `entry_hash`;
-- src/lib/audit/chain.ts) makes that tampering detectable.
--
-- Deliberately no foreign keys: a record can be deleted while its history must stay, and `actor_label`
-- keeps the username readable if the account is renamed or removed.
--
-- `category` and `action` follow the scheme in src/lib/audit/events.ts. There is no CHECK on
-- `category`: SQLite cannot alter a CHECK in place and the triggers forbid rebuilding the table, so the
-- code list is the single source of truth.
--
-- `scope_id` is the record a history is grouped by (a customer, a project), so "everything that happened
-- to this customer" is one query. `occurred_at` is UTC with milliseconds (ISO 8601); `id` is the strict
-- order of events.

CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor_user_id TEXT,            -- null for the system, the command line, or an unknown person signing in
  actor_label   TEXT NOT NULL,   -- username snapshot, or 'system' / 'cli:<script>' / '(unknown username)'
  category      TEXT NOT NULL,
  action        TEXT NOT NULL,
  subject_type  TEXT,
  subject_id    TEXT,
  scope_id      TEXT,
  summary       TEXT NOT NULL,   -- one human-readable line
  details_json  TEXT,
  prev_hash     TEXT,
  entry_hash    TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_log_occurred_at ON audit_log(occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log(actor_user_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_category ON audit_log(category, occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_scope ON audit_log(scope_id, occurred_at);

CREATE TRIGGER IF NOT EXISTS audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only: rows cannot be updated');
END;

CREATE TRIGGER IF NOT EXISTS audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only: rows cannot be deleted');
END;
