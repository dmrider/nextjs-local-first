import { checkCredentials, type PublicUser } from "@/lib/auth/users";
import { clearLoginState, loginKey, lockRemainingMs, recordFailedAttempt } from "@/lib/auth/lockout";

export type SignInResult =
  | { ok: true; user: PublicUser }
  | {
      ok: false;
      /**
       * `locked`: refused without checking the password, because of earlier
       * failures. `invalid`: the username or password was wrong (or the account
       * is deactivated).
       */
      kind: "locked" | "invalid";
      /** Why, for the audit log only. Never show it to the person signing in. */
      reason: "locked" | "unknown_user" | "inactive_account" | "wrong_password";
      /** True when this very attempt was the one that locked the account. */
      justLocked: boolean;
      /** Whole minutes until another try is allowed; set when locked. */
      retryAfterMinutes?: number;
    };

/**
 * One sign-in attempt, with the lockout applied. A locked account is refused
 * even with the right password, and the password is not checked at all. The
 * outcome is the same whether or not the username has an account, so neither
 * the answer nor the lockout reveals who does. The caller writes the audit
 * entries and sets the cookie.
 */
export async function attemptSignIn(username: string, password: string, now = Date.now()): Promise<SignInResult> {
  const key = loginKey(username);

  const remaining = lockRemainingMs(key, now);
  if (remaining > 0) {
    return { ok: false, kind: "locked", reason: "locked", justLocked: false, retryAfterMinutes: Math.ceil(remaining / 60_000) };
  }

  const check = await checkCredentials(username, password);
  if (check.ok) {
    clearLoginState(key);
    return { ok: true, user: check.user };
  }

  const failure = recordFailedAttempt(key, now);
  return {
    ok: false,
    kind: failure.locked ? "locked" : "invalid",
    reason: check.reason,
    justLocked: failure.locked,
    retryAfterMinutes: failure.locked ? Math.ceil((failure.lockedUntil! - now) / 60_000) : undefined,
  };
}

/** The one message for a locked account, the same for every username. */
export function lockedMessage(minutes: number): string {
  return `Too many failed attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}, or ask an Admin to reset your password.`;
}
