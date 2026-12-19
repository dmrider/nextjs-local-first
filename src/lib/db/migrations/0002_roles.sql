-- The example roles: Member, Reviewer and Admin, seeded as protected groups with fixed ids so code can
-- refer to them without a name lookup (ROLE_GROUP_IDS in src/lib/access/permissions.ts). Change the
-- names, ids and descriptions to your app's roles, here and in permissions.ts together.

INSERT OR IGNORE INTO groups (id, name, description, is_protected) VALUES
  ('role-member',   'Member',   'Creates and edits records',                    1),
  ('role-reviewer', 'Reviewer', 'Approves records',                             1),
  ('role-admin',    'Admin',    'Manages users and groups, reads the audit log', 1);
