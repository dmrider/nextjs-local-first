// An example permission matrix for three roles. Roles are the seeded, protected groups Member, Reviewer
// and Admin (migration 0002_roles.sql). A user may hold several roles; permissions are the union.
//
// This module is pure (no database, no Next.js) so the matrix can be unit tested. Looking up a user's
// roles lives in src/lib/auth/roles.ts and the guards for pages and Server Actions in
// src/lib/auth/current-user.ts.
//
// To add a permission: add the key to PERMISSION_GROUPS with the roles that hold it, and a line to the
// test that lists who holds what. Nothing else needs to change.

export const ROLE_NAMES = ["Member", "Reviewer", "Admin"] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

/** Fixed ids of the seeded role groups (migration 0002_roles.sql). */
export const ROLE_GROUP_IDS: Record<RoleName, string> = {
  Member: "role-member",
  Reviewer: "role-reviewer",
  Admin: "role-admin",
};

const ALL_ROLES: readonly RoleName[] = ["Member", "Reviewer", "Admin"];

export const PERMISSION_GROUPS = {
  "record.view": ALL_ROLES,
  "record.create": ["Member", "Reviewer"],
  "record.edit": ["Member", "Reviewer"],
  // Approve a record; the reviewer is never the only check (see approveRecord)
  "record.approve": ["Reviewer"],
  "record.delete": ["Admin"],
  // Users, roles and groups
  "users.manage": ["Admin"],
  // Read and export the audit log
  "audit.view": ["Admin"],
} as const satisfies Record<string, readonly RoleName[]>;

export type Permission = keyof typeof PERMISSION_GROUPS;

export function isRoleName(value: string): value is RoleName {
  return (ROLE_NAMES as readonly string[]).includes(value);
}

/** Role names among a user's group names, ignoring custom groups. */
export function rolesFromGroupNames(groupNames: readonly string[]): RoleName[] {
  return ROLE_NAMES.filter((role) => groupNames.includes(role));
}

/** True when any of the roles holds the permission. */
export function rolesHavePermission(roles: readonly RoleName[], permission: Permission): boolean {
  const allowed: readonly RoleName[] = PERMISSION_GROUPS[permission];
  return roles.some((role) => allowed.includes(role));
}

/** Every permission held by the union of the roles. */
export function permissionsForRoles(roles: readonly RoleName[]): Permission[] {
  return (Object.keys(PERMISSION_GROUPS) as Permission[]).filter((permission) =>
    rolesHavePermission(roles, permission),
  );
}
