// Runs against a throwaway SQLite file. DATABASE_PATH must be set before any
// module that reads src/lib/config.ts is imported, hence the dynamic imports.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(os.tmpdir(), "local-first-roles-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");

const { runMigrations } = await import("@/lib/db/migrate");
const { getDb } = await import("@/lib/db/client");
const { createUser, setUserActive } = await import("@/lib/auth/users");
const {
  listRolesForUser,
  listPermissionsForUser,
  setUserRoles,
  wouldLeaveNoAdmin,
  wouldLeaveNoRole,
  countActiveAdmins,
} = await import("@/lib/auth/roles");
const { createGroup, addGroupOwner, addGroupMember, canManageGroupMembers, getGroup, ProtectedGroupError } =
  await import("@/lib/auth/groups");

let counter = 0;
const newUser = (roles: Parameters<typeof createUser>[0]["roles"]) =>
  createUser({ username: `user-${++counter}`, password: "correct horse battery", roles });

before(() => {
  runMigrations();
});

after(() => {
  getDb().close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("seeded role groups", () => {
  it("creates Member, Reviewer and Admin as protected groups", () => {
    for (const name of ["Member", "Reviewer", "Admin"]) {
      const row = getDb().prepare(`SELECT is_protected FROM groups WHERE name = ?`).get(name) as
        | { is_protected: number }
        | undefined;
      assert.equal(row?.is_protected, 1, name);
    }
  });
});

describe("roles and permissions", () => {
  it("stores the roles a user is created with", async () => {
    const user = await newUser(["Reviewer", "Admin"]);
    assert.deepEqual(listRolesForUser(user.id), ["Reviewer", "Admin"]);
    const permissions = listPermissionsForUser(user.id);
    assert.ok(permissions.includes("record.approve"));
    assert.ok(permissions.includes("users.manage"));
  });

  it("keeps custom group memberships when roles change", async () => {
    const user = await newUser(["Member"]);
    const custom = createGroup({ name: `custom-${++counter}` });
    addGroupMember(custom.id, user.id);
    setUserRoles(user.id, ["Reviewer"]);
    assert.deepEqual(listRolesForUser(user.id), ["Reviewer"]);
    const stillMember = getDb()
      .prepare(`SELECT 1 FROM user_groups WHERE user_id = ? AND group_id = ?`)
      .get(user.id, custom.id);
    assert.ok(stillMember, "custom membership survives");
  });
});

describe("last Admin guard", () => {
  it("protects the only active Admin and releases it when there are two", async () => {
    // Start from a known state: no other active Admin.
    getDb().prepare(`DELETE FROM user_groups WHERE group_id = 'role-admin'`).run();
    const first = await newUser(["Admin"]);
    assert.equal(countActiveAdmins(), 1);
    assert.equal(wouldLeaveNoAdmin(first.id), true);

    const second = await newUser(["Admin"]);
    assert.equal(wouldLeaveNoAdmin(first.id), false);

    // A deactivated Admin does not count, so the remaining one is protected again.
    setUserActive(second.id, false);
    assert.equal(wouldLeaveNoAdmin(first.id), true);
  });

  it("does not protect a user who is not an Admin", async () => {
    const staff = await newUser(["Member"]);
    assert.equal(wouldLeaveNoAdmin(staff.id), false);
  });
});

describe("every user keeps a role", () => {
  it("flags removing a user's only role", async () => {
    const user = await newUser(["Member"]);
    assert.equal(wouldLeaveNoRole(user.id, "role-member"), true);
  });

  it("allows removing one of several roles", async () => {
    const user = await newUser(["Member", "Reviewer"]);
    assert.equal(wouldLeaveNoRole(user.id, "role-member"), false);
    assert.equal(wouldLeaveNoRole(user.id, "role-reviewer"), false);
  });

  it("ignores custom groups and groups the user is not in", async () => {
    const user = await newUser(["Reviewer"]);
    const custom = createGroup({ name: `custom-${++counter}` });
    addGroupMember(custom.id, user.id);
    assert.equal(wouldLeaveNoRole(user.id, custom.id), false);
    assert.equal(wouldLeaveNoRole(user.id, "role-admin"), false);
  });
});

describe("group owners cannot reach the role groups", () => {
  it("refuses owners on a role group", async () => {
    const user = await newUser(["Member"]);
    assert.throws(() => addGroupOwner("role-admin", user.id), ProtectedGroupError);
  });

  it("lets an owner of a custom group manage it but not Admin", async () => {
    const owner = await newUser(["Member"]);
    const custom = createGroup({ name: `custom-${++counter}` });
    addGroupOwner(custom.id, owner.id);

    assert.equal(canManageGroupMembers(owner.id, getGroup(custom.id)!), true);
    assert.equal(canManageGroupMembers(owner.id, getGroup("role-admin")!), false);
  });

  it("lets an Admin manage both", async () => {
    const admin = await newUser(["Admin"]);
    const custom = createGroup({ name: `custom-${++counter}` });
    assert.equal(canManageGroupMembers(admin.id, getGroup(custom.id)!), true);
    assert.equal(canManageGroupMembers(admin.id, getGroup("role-admin")!), true);
  });
});

