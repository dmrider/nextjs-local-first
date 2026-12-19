// Runs against a throwaway SQLite file. DATABASE_PATH and SESSION_SECRET must be
// set before any module that reads them is imported, hence the dynamic imports.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(os.tmpdir(), "local-first-signin-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");
process.env.SESSION_SECRET = "test-session-secret-test-session-secret";

const { runMigrations } = await import("@/lib/db/migrate");
const { getDb } = await import("@/lib/db/client");
const { createUser, listUsers, setPassword, setUserActive, checkCredentials, getUserById } = await import(
  "@/lib/auth/users"
);
const { hashPassword } = await import("@/lib/auth/password");
const { attemptSignIn, lockedMessage } = await import("@/lib/auth/sign-in");
const lockout = await import("@/lib/auth/lockout");
const { sessionIsCurrent } = await import("@/lib/auth/session");
const { generateTemporaryPassword } = await import("@/lib/auth/temporary-password");

const { MAX_FAILED_ATTEMPTS, FAILURE_WINDOW_MS, LOCK_DURATION_MS, loginKey, lockRemainingMs, recordFailedAttempt, clearLoginState } =
  lockout;

const PASSWORD = "correct horse battery";
const MINUTE = 60_000;
const T0 = Date.UTC(2026, 9, 24, 12, 0, 0);

let counter = 0;
const newUser = () => createUser({ username: `signin-${++counter}`, password: PASSWORD, roles: ["Member"] });

before(() => {
  runMigrations();
});

after(() => {
  getDb().close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("lockout timing", () => {
  it("locks on the fifth failure within 15 minutes, not before", () => {
    const key = loginKey("timing-a");
    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
      assert.deepEqual(recordFailedAttempt(key, T0 + i * 1000), { locked: false }, `failure ${i}`);
      assert.equal(lockRemainingMs(key, T0 + i * 1000), 0);
    }
    const fifth = recordFailedAttempt(key, T0 + 5000);
    assert.equal(fifth.locked, true);
    assert.equal(fifth.lockedUntil, T0 + 5000 + LOCK_DURATION_MS);
    assert.equal(lockRemainingMs(key, T0 + 5000), LOCK_DURATION_MS);
  });

  it("does not count failures that fall outside the 15-minute window", () => {
    const key = loginKey("timing-b");
    for (let i = 0; i < 4; i++) recordFailedAttempt(key, T0 + i * 1000);
    // The fifth comes after the first four have aged out of the window.
    assert.deepEqual(recordFailedAttempt(key, T0 + FAILURE_WINDOW_MS + 10_000), { locked: false });
  });

  it("releases after 15 minutes and then gives a fresh allowance", () => {
    const key = loginKey("timing-c");
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) recordFailedAttempt(key, T0);
    assert.ok(lockRemainingMs(key, T0 + LOCK_DURATION_MS - 1) > 0);
    assert.equal(lockRemainingMs(key, T0 + LOCK_DURATION_MS), 0);

    const later = T0 + LOCK_DURATION_MS + 1000;
    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) {
      assert.equal(recordFailedAttempt(key, later + i).locked, false);
    }
  });

  it("clearLoginState lifts a lock and forgets the failures", () => {
    const key = loginKey("timing-d");
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) recordFailedAttempt(key, T0);
    clearLoginState(key);
    assert.equal(lockRemainingMs(key, T0), 0);
    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) assert.equal(recordFailedAttempt(key, T0).locked, false);
  });

  it("keys on the username without case or surrounding spaces, and never stores it", () => {
    assert.equal(loginKey("  Hunter2-Typed-In-The-Wrong-Box "), loginKey("hunter2-typed-in-the-wrong-box"));
    assert.notEqual(loginKey("alice"), loginKey("bob"));

    recordFailedAttempt(loginKey("hunter2-typed-in-the-wrong-box"), T0);
    const dump = JSON.stringify([
      getDb().prepare(`SELECT * FROM login_failures`).all(),
      getDb().prepare(`SELECT * FROM login_locks`).all(),
    ]);
    assert.ok(!dump.includes("hunter2"), "no username in the lockout tables");
  });
});

describe("attemptSignIn", () => {
  it("locks on the fifth wrong password, even for the right one afterwards, until it expires", async () => {
    const user = await newUser();
    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
      const result = await attemptSignIn(user.username, "wrong", T0 + i);
      assert.equal(result.ok, false);
      assert.equal(!result.ok && result.kind, "invalid", `failure ${i}`);
      assert.equal(!result.ok && result.reason, "wrong_password");
    }
    const fifth = await attemptSignIn(user.username, "wrong", T0 + 10);
    assert.ok(!fifth.ok && fifth.kind === "locked" && fifth.justLocked && fifth.retryAfterMinutes === 15);

    // Right password while locked: refused without being checked.
    const during = await attemptSignIn(user.username, PASSWORD, T0 + 10 + 5 * MINUTE);
    assert.ok(!during.ok && during.kind === "locked" && during.reason === "locked" && !during.justLocked);
    assert.equal(!during.ok && during.retryAfterMinutes, 10);

    // Attempts during a lock do not extend it.
    const end = await attemptSignIn(user.username, PASSWORD, T0 + 10 + LOCK_DURATION_MS);
    assert.equal(end.ok, true);
  });

  it("a successful sign-in forgets earlier failures", async () => {
    const user = await newUser();
    for (let i = 0; i < 3; i++) await attemptSignIn(user.username, "wrong", T0 + i);
    assert.equal((await attemptSignIn(user.username, PASSWORD, T0 + 10)).ok, true);
    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) {
      const result = await attemptSignIn(user.username, "wrong", T0 + 20 + i);
      assert.ok(!result.ok && result.kind === "invalid", `failure ${i + 1} after the success`);
    }
  });

  it("treats a username with no account exactly like one with an account", async () => {
    const known = await newUser();
    const outcomes = async (username: string, base: number) => {
      const seen: string[] = [];
      for (let i = 0; i < MAX_FAILED_ATTEMPTS + 1; i++) {
        const r = await attemptSignIn(username, "wrong", base + i);
        seen.push(r.ok ? "ok" : `${r.kind}/${r.justLocked}`);
      }
      return seen;
    };
    const forKnown = await outcomes(known.username, T0);
    const forUnknown = await outcomes("nobody-has-this-name", T0);
    assert.deepEqual(forUnknown, forKnown);
    assert.deepEqual(forKnown, ["invalid/false", "invalid/false", "invalid/false", "invalid/false", "locked/true", "locked/false"]);
  });

  it("reports why, for the log, and counts a deactivated account like any other", async () => {
    const user = await newUser();
    setUserActive(user.id, false);
    const result = await attemptSignIn(user.username, PASSWORD, T0);
    assert.ok(!result.ok && result.kind === "invalid" && result.reason === "inactive_account");
    const unknown = await attemptSignIn("does-not-exist", "x", T0);
    assert.ok(!unknown.ok && unknown.reason === "unknown_user");
  });

  it("words the lock the same for everyone", () => {
    assert.match(lockedMessage(15), /Try again in 15 minutes/);
    assert.match(lockedMessage(1), /Try again in 1 minute,/);
  });
});

describe("passwords and sessions", () => {
  it("setPassword replaces the password, flags a forced change, and stamps the time", async () => {
    const user = await newUser();
    const before = Math.floor(Date.now() / 1000);
    setPassword(user.id, await hashPassword("a brand new password"), { mustChange: true });

    const row = getUserById(user.id)!;
    assert.equal(row.must_change_password, 1);
    assert.ok(row.password_changed_at >= before);

    assert.equal((await checkCredentials(user.username, PASSWORD)).ok, false, "old password refused");
    const ok = await checkCredentials(user.username, "a brand new password");
    assert.ok(ok.ok && ok.user.mustChangePassword);

    setPassword(user.id, await hashPassword("chosen by the user"), { mustChange: false });
    assert.equal(getUserById(user.id)!.must_change_password, 0);
  });

  it("flags a user created with someone else's password for a forced change", async () => {
    const { insertUser } = await import("@/lib/auth/users");
    const created = insertUser({
      username: `created-${++counter}`,
      passwordHash: await hashPassword("typed by the admin"),
      roles: ["Member"],
      mustChangePassword: true,
    });
    assert.equal(created.mustChangePassword, true);
    const ok = await checkCredentials(created.username, "typed by the admin");
    assert.ok(ok.ok && ok.user.mustChangePassword);

    // The default is no forced change (the first Admin, created on the command line).
    const first = insertUser({ username: `created-${++counter}`, passwordHash: await hashPassword("x"), roles: ["Admin"] });
    assert.equal(first.mustChangePassword, false);
  });

  it("ends sessions issued before the password changed, and keeps later ones", () => {
    assert.equal(sessionIsCurrent(1000, 0), true, "a password never changed");
    assert.equal(sessionIsCurrent(undefined, 0), true);
    assert.equal(sessionIsCurrent(999, 1000), false, "issued before");
    assert.equal(sessionIsCurrent(1000, 1000), true, "issued in the same second");
    assert.equal(sessionIsCurrent(1001, 1000), true, "issued after");
    assert.equal(sessionIsCurrent(undefined, 1000), false, "no issue time, cannot prove it is newer");
  });

  it("shows profile fields on the public user", async () => {
    const user = await newUser();
    getDb()
      .prepare(`UPDATE users SET display_name = ? WHERE id = ?`)
      .run("Alex Example", user.id);
    const found = listUsers().find((u) => u.id === user.id)!;
    assert.equal(found.displayName, "Alex Example");
    assert.equal(found.mustChangePassword, false);
  });
});

describe("temporary passwords", () => {
  it("look like kqmv-7xrt-2hpz, without look-alike characters", () => {
    for (let i = 0; i < 50; i++) {
      assert.match(generateTemporaryPassword(), /^[abcdefghjkmnpqrstuvwxyz2-9]{4}-[abcdefghjkmnpqrstuvwxyz2-9]{4}-[abcdefghjkmnpqrstuvwxyz2-9]{4}$/);
    }
  });

  it("are not repeated, and are long enough to be accepted as a password", () => {
    const seen = new Set(Array.from({ length: 500 }, generateTemporaryPassword));
    assert.equal(seen.size, 500);
    assert.ok(generateTemporaryPassword().length >= 8);
  });
});
