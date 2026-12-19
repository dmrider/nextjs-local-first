import { createHmac } from "node:crypto";
import { getDb, withTransaction } from "@/lib/db/client";

// Sign-in lockout: 5 failed attempts
// within 15 minutes lock the account for 15 minutes. It lives here, in the
// login path, because the Edge-side proxy.ts cannot read SQLite.
//
// State is keyed by loginKey(), a keyed hash of the username, for two reasons:
// - a username that matches no account counts and locks exactly like a real
//   one, so "too many attempts" cannot be used to find out who has an account
// - people sometimes type their password into the username field; a hash means
//   it is never stored. The audit log holds the permanent record, this table
//   is only working state and its rows are deleted as they expire.
//
// Every function takes `now` (Unix milliseconds) so the timing can be tested.

export const MAX_FAILED_ATTEMPTS = 5;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const LOCK_DURATION_MS = 15 * 60 * 1000;

/** Case-insensitive, so "Admin" and "admin" share one allowance. Needs SESSION_SECRET (as signing in does). */
export function loginKey(username: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET is missing or too short (need >= 32 chars). Set it in .env.");
  }
  return createHmac("sha256", secret).update(`login-attempts:${username.trim().toLowerCase()}`).digest("hex");
}

/** Milliseconds left on a lock, or 0 if the account is not locked. */
export function lockRemainingMs(key: string, now: number): number {
  const row = getDb().prepare(`SELECT locked_until FROM login_locks WHERE key = ?`).get(key) as
    | { locked_until: number }
    | undefined;
  if (!row) return 0;
  if (row.locked_until > now) return row.locked_until - now;
  getDb().prepare(`DELETE FROM login_locks WHERE key = ?`).run(key); // expired
  return 0;
}

/**
 * Counts one failed attempt. Locks the account when it is the fifth within the
 * window; the failures are then forgotten so the person starts fresh when the
 * lock ends. Do not call it for an attempt that was refused because of a lock.
 */
export function recordFailedAttempt(key: string, now: number): { locked: boolean; lockedUntil?: number } {
  return withTransaction(() => {
    const db = getDb();
    // Housekeeping, so random usernames cannot grow the tables without limit.
    db.prepare(`DELETE FROM login_failures WHERE failed_at <= ?`).run(now - FAILURE_WINDOW_MS);
    db.prepare(`DELETE FROM login_locks WHERE locked_until <= ?`).run(now);

    db.prepare(`INSERT INTO login_failures (key, failed_at) VALUES (?, ?)`).run(key, now);
    const { c } = db
      .prepare(`SELECT COUNT(*) AS c FROM login_failures WHERE key = ? AND failed_at > ?`)
      .get(key, now - FAILURE_WINDOW_MS) as { c: number };
    if (c < MAX_FAILED_ATTEMPTS) return { locked: false };

    const lockedUntil = now + LOCK_DURATION_MS;
    db.prepare(
      `INSERT INTO login_locks (key, locked_until) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET locked_until = excluded.locked_until`,
    ).run(key, lockedUntil);
    db.prepare(`DELETE FROM login_failures WHERE key = ?`).run(key);
    return { locked: true, lockedUntil };
  });
}

/** Forgets the failures and any lock: after a successful sign-in, and when an Admin resets the password. */
export function clearLoginState(key: string): void {
  withTransaction(() => {
    getDb().prepare(`DELETE FROM login_failures WHERE key = ?`).run(key);
    getDb().prepare(`DELETE FROM login_locks WHERE key = ?`).run(key);
  });
}
