import { randomUUID } from "node:crypto";
import { getDb, withTransaction } from "@/lib/db/client";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { listRolesForUser, setUserRoles } from "@/lib/auth/roles";
import type { RoleName } from "@/lib/access/permissions";

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  active: number;
  created_at: string;
  display_name: string | null;
  /** 1 after an Admin reset, until the person chooses their own password. */
  must_change_password: number;
  /** Unix seconds; a session issued before it is refused (see sessionIsCurrent). */
  password_changed_at: number;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string | null;
  roles: RoleName[];
  active: boolean;
  mustChangePassword: boolean;
  createdAt: string;
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    roles: listRolesForUser(row.id),
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
    createdAt: row.created_at,
  };
}

/**
 * Synchronous half of createUser(), for callers that must write an audit entry
 * in the same transaction: hash the password first (it is async), then call
 * this inside withTransaction() together with recordAudit(). The user and
 * their roles are written atomically.
 */
export function insertUser(params: {
  username: string;
  passwordHash: string;
  roles: readonly RoleName[];
  /**
   * True when someone else chose the password (an Admin creating the account):
   * the person must choose their own at first sign-in, the same flow as after
   * a reset. False for the first Admin, who typed their own on the command line.
   */
  mustChangePassword?: boolean;
}): PublicUser {
  const id = randomUUID();
  return withTransaction(() => {
    getDb()
      .prepare(`INSERT INTO users (id, username, password_hash, must_change_password) VALUES (?, ?, ?, ?)`)
      .run(id, params.username, params.passwordHash, params.mustChangePassword ? 1 : 0);
    setUserRoles(id, params.roles);
    return toPublicUser(getUserById(id)!);
  });
}

/** Creates a user without an audit entry (tests, and callers that record their own). */
export async function createUser(params: {
  username: string;
  password: string;
  roles: readonly RoleName[];
}): Promise<PublicUser> {
  return insertUser({
    username: params.username,
    passwordHash: await hashPassword(params.password),
    roles: params.roles,
  });
}

export function getUserById(id: string): UserRow | undefined {
  return getDb().prepare(`SELECT * FROM users WHERE id = ?`).get(id) as
    | UserRow
    | undefined;
}

export function getUserByUsername(username: string): UserRow | undefined {
  return getDb().prepare(`SELECT * FROM users WHERE username = ?`).get(username) as
    | UserRow
    | undefined;
}

export function listUsers(): PublicUser[] {
  const rows = getDb()
    .prepare(`SELECT * FROM users ORDER BY created_at ASC`)
    .all() as unknown as UserRow[];
  return rows.map(toPublicUser);
}

export function setUserActive(id: string, active: boolean): void {
  getDb()
    .prepare(`UPDATE users SET active = ? WHERE id = ?`)
    .run(active ? 1 : 0, id);
}

/**
 * Stores a new password and ends every session issued before now. `mustChange`
 * is true for an Admin's reset (the person has to choose their own at next
 * sign-in) and false when they have just chosen it. Does not touch the sign-in
 * lockout: clear that with clearLoginState().
 */
export function setPassword(userId: string, passwordHash: string, options: { mustChange: boolean }): void {
  getDb()
    .prepare(
      `UPDATE users SET password_hash = ?, must_change_password = ?, password_changed_at = ? WHERE id = ?`,
    )
    .run(passwordHash, options.mustChange ? 1 : 0, Math.floor(Date.now() / 1000), userId);
}

// Checking a password against this when the account is missing or deactivated
// keeps those answers as slow as a wrong password, so response time does not
// reveal which usernames exist.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword("not-a-real-password"));

export type CredentialCheck =
  | { ok: true; user: PublicUser }
  | {
      ok: false;
      /** Why it failed. For the audit log only: never show this to the person signing in. */
      reason: "unknown_user" | "inactive_account" | "wrong_password";
      /** The matching account, if there is one. */
      userId: string | null;
      username: string | null;
    };

/** Succeeds if the username/password pair is valid and the account is active. */
export async function checkCredentials(username: string, password: string): Promise<CredentialCheck> {
  const row = getUserByUsername(username);
  if (!row) {
    await verifyPassword(password, await getDummyHash());
    return { ok: false, reason: "unknown_user", userId: null, username: null };
  }
  if (row.active !== 1) {
    await verifyPassword(password, await getDummyHash());
    return { ok: false, reason: "inactive_account", userId: row.id, username: row.username };
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) return { ok: false, reason: "wrong_password", userId: row.id, username: row.username };
  return { ok: true, user: toPublicUser(row) };
}
