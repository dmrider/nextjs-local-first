import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE_NAME, sessionIsCurrent, verifySessionToken } from "@/lib/auth/session";
import { getUserById, type UserRow } from "@/lib/auth/users";
import { listPermissionsForUser } from "@/lib/auth/roles";
import type { Permission } from "@/lib/access/permissions";

/**
 * Re-reads the user row from the DB rather than trusting the JWT payload
 * alone, so a deactivated/deleted account stops working as soon as the
 * page is re-rendered, not just when the (8h) session expires. A session
 * issued before the account's last password change or reset is refused too.
 *
 * Returns a user who must still change a temporary password; the guards below
 * keep them on the change-password page.
 */
export async function getCurrentUser(): Promise<UserRow | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const payload = await verifySessionToken(token);
  if (!payload) return null;

  const user = getUserById(payload.userId);
  if (!user || user.active !== 1) return null;
  if (!sessionIsCurrent(payload.iat, user.password_changed_at)) return null;
  return user;
}

/** For use at the top of a Server Component / layout that requires login. */
export async function requireUser(): Promise<UserRow> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // After an Admin's reset, nothing works until the person has chosen their own password.
  if (user.must_change_password === 1) redirect("/change-password");
  return user;
}

/**
 * For use at the top of a Server Component or Server Action. Sends the user
 * to the home page when none of their roles holds the permission. The matrix
 * is in `src/lib/access/permissions.ts`. Hiding a link or button is only a
 * convenience; this is the check that enforces it.
 */
export async function requirePermission(permission: Permission): Promise<UserRow> {
  const user = await requireUser();
  if (!listPermissionsForUser(user.id).includes(permission)) redirect("/");
  return user;
}

/** For a Route Handler, which cannot redirect: null when the user lacks the permission. */
export async function getUserWithPermission(permission: Permission): Promise<UserRow | null> {
  const user = await getCurrentUser();
  if (!user || user.must_change_password === 1) return null;
  return listPermissionsForUser(user.id).includes(permission) ? user : null;
}
