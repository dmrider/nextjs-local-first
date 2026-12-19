import { getDb, withTransaction } from "@/lib/db/client";
import {
  ROLE_GROUP_IDS,
  ROLE_NAMES,
  permissionsForRoles,
  rolesFromGroupNames,
  type Permission,
  type RoleName,
} from "@/lib/access/permissions";

/** Roles are the seeded protected groups; custom groups are ignored here. */
export function listRolesForUser(userId: string): RoleName[] {
  const rows = getDb()
    .prepare(
      `SELECT g.name AS name FROM groups g
       JOIN user_groups ug ON ug.group_id = g.id
       WHERE ug.user_id = ? AND g.is_protected = 1`,
    )
    .all(userId) as unknown as { name: string }[];
  return rolesFromGroupNames(rows.map((row) => row.name));
}

export function listPermissionsForUser(userId: string): Permission[] {
  return permissionsForRoles(listRolesForUser(userId));
}

/** Replaces the user's role memberships. Custom group memberships are untouched. */
export function setUserRoles(userId: string, roles: readonly RoleName[]): void {
  const db = getDb();
  withTransaction(() => {
    db.prepare(
      `DELETE FROM user_groups WHERE user_id = ? AND group_id IN (${ROLE_NAMES.map(() => "?").join(", ")})`,
    ).run(userId, ...ROLE_NAMES.map((role) => ROLE_GROUP_IDS[role]));
    const insert = db.prepare(`INSERT OR IGNORE INTO user_groups (user_id, group_id) VALUES (?, ?)`);
    for (const role of new Set(roles)) insert.run(userId, ROLE_GROUP_IDS[role]);
  });
}

/** Active users who hold the Admin role. */
export function countActiveAdmins(): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS c FROM users u
       JOIN user_groups ug ON ug.user_id = u.id
       WHERE ug.group_id = ? AND u.active = 1`,
    )
    .get(ROLE_GROUP_IDS.Admin) as { c: number };
  return row.c;
}

export function isActiveAdmin(userId: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM users u
       JOIN user_groups ug ON ug.user_id = u.id
       WHERE u.id = ? AND u.active = 1 AND ug.group_id = ?`,
    )
    .get(userId, ROLE_GROUP_IDS.Admin);
  return row !== undefined;
}

/**
 * Every user must keep at least one role: a user with none can sign in but do
 * nothing. True when removing the user from this group would take their last
 * role. False for custom groups and for a user who is not in the group.
 */
export function wouldLeaveNoRole(userId: string, groupId: string): boolean {
  const role = ROLE_NAMES.find((name) => ROLE_GROUP_IDS[name] === groupId);
  if (!role) return false;
  const roles = listRolesForUser(userId);
  return roles.length === 1 && roles[0] === role;
}

/**
 * The system must always keep at least one active Admin. True when removing
 * this user's Admin role, or deactivating them, would leave none.
 */
export function wouldLeaveNoAdmin(userId: string): boolean {
  return isActiveAdmin(userId) && countActiveAdmins() <= 1;
}
