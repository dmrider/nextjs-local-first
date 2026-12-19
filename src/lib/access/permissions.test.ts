import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PERMISSION_GROUPS,
  ROLE_NAMES,
  permissionsForRoles,
  rolesFromGroupNames,
  type Permission,
  type RoleName,
} from "./permissions";

describe("permission matrix", () => {
  it("is exactly this table, so any change shows up in review", () => {
    const table = Object.fromEntries(
      ROLE_NAMES.map((role) => [role, permissionsForRoles([role])]),
    ) as Record<RoleName, Permission[]>;
    assert.deepEqual(table, {
      Member: ["record.view", "record.create", "record.edit"],
      Reviewer: ["record.view", "record.create", "record.edit", "record.approve"],
      Admin: ["record.view", "record.delete", "users.manage", "audit.view"],
    });
  });

  it("gives a user with no role nothing", () => {
    assert.deepEqual(permissionsForRoles([]), []);
  });

  it("takes the union when a user holds several roles", () => {
    const both = permissionsForRoles(["Reviewer", "Admin"]);
    assert.ok(both.includes("record.approve"), "Reviewer part");
    assert.ok(both.includes("users.manage"), "Admin part");
    const member = permissionsForRoles(["Member"]);
    assert.ok(!member.includes("record.approve"));
    assert.ok(!member.includes("users.manage"));
  });

  it("never grants more by listing a role twice", () => {
    assert.deepEqual(permissionsForRoles(["Reviewer", "Reviewer"]), permissionsForRoles(["Reviewer"]));
  });

  it("only names known roles in the matrix", () => {
    for (const roles of Object.values(PERMISSION_GROUPS)) {
      for (const role of roles) assert.ok(ROLE_NAMES.includes(role), role);
    }
  });
});

describe("rolesFromGroupNames", () => {
  it("keeps the roles and ignores custom groups", () => {
    assert.deepEqual(rolesFromGroupNames(["Night Shift", "Admin", "Reviewer"]), ["Reviewer", "Admin"]);
  });

  it("returns nothing for custom groups only", () => {
    assert.deepEqual(rolesFromGroupNames(["Night Shift"]), []);
  });
});
