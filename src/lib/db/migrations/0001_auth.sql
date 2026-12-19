-- Local accounts and groups. Roles are groups too: the seeded, protected ones (0002_roles.sql). A user
-- may belong to several groups and gets the union of their roles' permissions
-- (src/lib/access/permissions.ts).
--
-- `must_change_password` is set by an Admin's password reset and cleared when the person chooses their
-- own. `password_changed_at` (Unix seconds) ends every session issued before a password change or reset:
-- a session token older than it is refused. 0 means never changed.

CREATE TABLE IF NOT EXISTS users (
  id                   TEXT PRIMARY KEY,
  username             TEXT UNIQUE NOT NULL,
  password_hash        TEXT NOT NULL,
  display_name         TEXT,
  active               INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  password_changed_at  INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

-- `is_protected` marks the role groups: they cannot have owners, and only an Admin changes who is in
-- them, so the owner of a custom group can never promote anyone to Admin.
CREATE TABLE IF NOT EXISTS groups (
  id           TEXT PRIMARY KEY,
  name         TEXT UNIQUE NOT NULL,
  description  TEXT,
  is_protected INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_groups (
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, group_id)
);

-- The owner of a custom group may add and remove its members without being an Admin.
CREATE TABLE IF NOT EXISTS group_owners (
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, group_id)
);

CREATE INDEX IF NOT EXISTS idx_user_groups_group_id ON user_groups(group_id);
CREATE INDEX IF NOT EXISTS idx_group_owners_group_id ON group_owners(group_id);
