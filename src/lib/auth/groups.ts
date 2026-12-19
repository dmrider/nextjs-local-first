import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db/client";
import { listPermissionsForUser } from "@/lib/auth/roles";

export interface GroupRow {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  /** 1 for the seeded role groups; see migration 0002_roles.sql. */
  is_protected: number;
}

/**
 * Thrown when someone tries to give a role group an owner. Role groups are
 * managed by Admin only: an owner of a custom group must never be able to add
 * anyone to Admin.
 */
export class ProtectedGroupError extends Error {
  constructor(message = "Role groups cannot have owners and are managed by Admin only.") {
    super(message);
    this.name = "ProtectedGroupError";
  }
}

export interface GroupMember {
  id: string;
  username: string;
  isOwner: boolean;
}

export function createGroup(params: { name: string; description?: string }): GroupRow {
  const id = randomUUID();
  getDb()
    .prepare(`INSERT INTO groups (id, name, description) VALUES (?, ?, ?)`)
    .run(id, params.name, params.description ?? null);
  return getDb().prepare(`SELECT * FROM groups WHERE id = ?`).get(id) as unknown as GroupRow;
}

export function listGroups(): GroupRow[] {
  return getDb()
    .prepare(`SELECT * FROM groups ORDER BY name ASC`)
    .all() as unknown as GroupRow[];
}

export function getGroup(id: string): GroupRow | undefined {
  return getDb().prepare(`SELECT * FROM groups WHERE id = ?`).get(id) as
    | GroupRow
    | undefined;
}

export function listGroupMembers(groupId: string): GroupMember[] {
  return getDb()
    .prepare(
      `SELECT u.id AS id, u.username AS username,
              EXISTS(SELECT 1 FROM group_owners go WHERE go.group_id = ? AND go.user_id = u.id) AS isOwner
       FROM users u
       JOIN user_groups ug ON ug.user_id = u.id
       WHERE ug.group_id = ?
       ORDER BY u.username ASC`,
    )
    .all(groupId, groupId) as unknown as GroupMember[];
}

export function listGroupOwners(groupId: string): GroupMember[] {
  return getDb()
    .prepare(
      `SELECT u.id AS id, u.username AS username, 1 AS isOwner
       FROM users u
       JOIN group_owners go ON go.user_id = u.id
       WHERE go.group_id = ?
       ORDER BY u.username ASC`,
    )
    .all(groupId) as unknown as GroupMember[];
}

export function isGroupOwner(groupId: string, userId: string): boolean {
  // A role group never has owners, even if a row was inserted by hand.
  if (getGroup(groupId)?.is_protected === 1) return false;
  const row = getDb()
    .prepare(`SELECT 1 FROM group_owners WHERE group_id = ? AND user_id = ?`)
    .get(groupId, userId);
  return row !== undefined;
}

/**
 * A custom group's membership is managed by its owners or by an Admin. The
 * role groups are managed by Admin only, so an owner of a
 * custom group can never add anyone to Admin.
 */
export function canManageGroupMembers(userId: string, group: GroupRow): boolean {
  const isAdmin = listPermissionsForUser(userId).includes("users.manage");
  if (group.is_protected === 1) return isAdmin;
  return isAdmin || isGroupOwner(group.id, userId);
}

export function addGroupOwner(groupId: string, userId: string): void {
  if (getGroup(groupId)?.is_protected === 1) throw new ProtectedGroupError();
  addGroupMember(groupId, userId); // an owner must also be a member
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO group_owners (group_id, user_id) VALUES (?, ?)`,
    )
    .run(groupId, userId);
}

export function removeGroupOwner(groupId: string, userId: string): void {
  getDb()
    .prepare(`DELETE FROM group_owners WHERE group_id = ? AND user_id = ?`)
    .run(groupId, userId);
}

export function addGroupMember(groupId: string, userId: string): void {
  getDb()
    .prepare(`INSERT OR IGNORE INTO user_groups (group_id, user_id) VALUES (?, ?)`)
    .run(groupId, userId);
}

export function removeGroupMember(groupId: string, userId: string): void {
  // Removing a member also drops ownership -- can't own a group you're not in.
  getDb()
    .prepare(`DELETE FROM group_owners WHERE group_id = ? AND user_id = ?`)
    .run(groupId, userId);
  getDb()
    .prepare(`DELETE FROM user_groups WHERE group_id = ? AND user_id = ?`)
    .run(groupId, userId);
}

export function listGroupsOwnedBy(userId: string): GroupRow[] {
  return getDb()
    .prepare(
      `SELECT g.* FROM groups g
       JOIN group_owners go ON go.group_id = g.id
       WHERE go.user_id = ? AND g.is_protected = 0
       ORDER BY g.name ASC`,
    )
    .all(userId) as unknown as GroupRow[];
}
