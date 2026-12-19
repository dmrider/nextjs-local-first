// Runs against a throwaway SQLite file. DATABASE_PATH must be set before any
// module that reads src/lib/config.ts is imported, hence the dynamic imports.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(os.tmpdir(), "local-first-audit-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");
process.env.SESSION_SECRET = "test-session-secret-test-session-secret"; // the audit hash chain is keyed from it

const { runMigrations } = await import("@/lib/db/migrate");
const { getDb, withTransaction, afterCommit } = await import("@/lib/db/client");
const { recordAudit, userActor, SYSTEM_ACTOR, cliActor } = await import("@/lib/audit/audit");
const { AUDIT_ACTIONS, AUDIT_CATEGORIES, RESERVED_AUDIT_ACTIONS, auditCategoryFor } = await import(
  "@/lib/audit/events"
);
const { createUser, insertUser, setUserActive, checkCredentials } = await import("@/lib/auth/users");

interface AuditRow {
  id: number;
  occurred_at: string;
  actor_user_id: string | null;
  actor_label: string;
  category: string;
  action: string;
  subject_type: string | null;
  subject_id: string | null;
  scope_id: string | null;
  summary: string;
  details_json: string | null;
}

const rows = () => getDb().prepare(`SELECT * FROM audit_log ORDER BY id`).all() as unknown as AuditRow[];
const count = () => rows().length;

let counter = 0;
const newUser = () => createUser({ username: `user-${++counter}`, password: "correct horse battery", roles: ["Member"] });

before(() => {
  runMigrations();
});

after(() => {
  getDb().close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("audit_log is append-only", () => {
  it("refuses UPDATE and DELETE, and leaves the row untouched", () => {
    const id = recordAudit({ actor: SYSTEM_ACTOR, action: "record.create", summary: "original" });
    const before = count();

    assert.throws(() => getDb().prepare(`UPDATE audit_log SET summary = 'changed' WHERE id = ?`).run(id), /append-only/);
    assert.throws(() => getDb().prepare(`DELETE FROM audit_log WHERE id = ?`).run(id), /append-only/);
    assert.throws(() => getDb().exec(`DELETE FROM audit_log`), /append-only/);

    assert.equal(count(), before);
    assert.equal(rows().find((r) => r.id === id)?.summary, "original");
  });

  it("refuses an UPDATE inside a transaction too", () => {
    const id = recordAudit({ actor: SYSTEM_ACTOR, action: "record.delete", summary: "kept" });
    assert.throws(
      () => withTransaction(() => getDb().prepare(`UPDATE audit_log SET actor_label = 'x' WHERE id = ?`).run(id)),
      /append-only/,
    );
    assert.equal(rows().find((r) => r.id === id)?.actor_label, "system");
  });
});

describe("recordAudit", () => {
  it("derives the category from the action and stores every field", async () => {
    const user = await newUser();
    const id = recordAudit({
      actor: userActor(user),
      action: "record.create",
      summary: "Created a record",
      subject: { type: "record", id: "r-1" },
      scopeId: "r-1",
      details: { has_email: true },
    });

    const row = rows().find((r) => r.id === id)!;
    assert.equal(row.category, "Record");
    assert.equal(row.action, "record.create");
    assert.equal(row.actor_user_id, user.id);
    assert.equal(row.actor_label, user.username);
    assert.equal(row.subject_type, "record");
    assert.equal(row.subject_id, "r-1");
    assert.equal(row.scope_id, "r-1");
    assert.deepEqual(JSON.parse(row.details_json!), { has_email: true });
    assert.match(row.occurred_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it("keeps null fields null for the system and the command line", () => {
    const system = recordAudit({ actor: SYSTEM_ACTOR, action: "record.create", summary: "s" });
    const cli = recordAudit({ actor: cliActor("seed-admin"), action: "user.create", summary: "c" });
    const [s, c] = [system, cli].map((id) => rows().find((r) => r.id === id)!);
    assert.equal(s.actor_user_id, null);
    assert.equal(s.actor_label, "system");
    assert.equal(s.details_json, null);
    assert.equal(s.scope_id, null);
    assert.equal(c.actor_label, "cli:seed-admin");
  });

  it("orders entries strictly by id", () => {
    const a = recordAudit({ actor: SYSTEM_ACTOR, action: "record.create", summary: "a" });
    const b = recordAudit({ actor: SYSTEM_ACTOR, action: "record.create", summary: "b" });
    assert.ok(b > a);
  });

  it("works outside any transaction, and accepts the view action", () => {
    // A read path has no surrounding write transaction.
    const id = recordAudit({
      actor: SYSTEM_ACTOR,
      action: "record.view",
      summary: "Viewed a record",
      subject: { type: "record", id: "r-9" },
      scopeId: "r-9",
    });
    assert.equal(rows().find((r) => r.id === id)?.category, "View");
  });
});

describe("a change and its entry succeed or fail together", () => {
  const groupCount = () => (getDb().prepare(`SELECT COUNT(*) AS c FROM groups`).get() as { c: number }).c;
  const addGroup = (name: string) => getDb().prepare(`INSERT INTO groups (id, name) VALUES (?, ?)`).run(name, name);

  it("commits both", () => {
    const [groups, entries] = [groupCount(), count()];
    withTransaction(() => {
      addGroup("tx-commit");
      recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: "tx-commit" });
    });
    assert.equal(groupCount(), groups + 1);
    assert.equal(count(), entries + 1);
  });

  it("rolls back the change when the entry cannot be written", () => {
    const [groups, entries] = [groupCount(), count()];
    assert.throws(() =>
      withTransaction(() => {
        addGroup("tx-bad-entry");
        // A NOT NULL column left empty: the audit INSERT fails.
        recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: undefined as unknown as string });
      }),
    );
    assert.equal(groupCount(), groups);
    assert.equal(count(), entries);
  });

  it("rolls back the entry when the change fails afterwards", () => {
    const [groups, entries] = [groupCount(), count()];
    assert.throws(
      () =>
        withTransaction(() => {
          addGroup("tx-late-failure");
          recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: "tx-late-failure" });
          throw new Error("boom");
        }),
      /boom/,
    );
    assert.equal(groupCount(), groups);
    assert.equal(count(), entries);
  });

  it("nests: an inner failure that is caught keeps the outer work", () => {
    const entries = count();
    withTransaction(() => {
      addGroup("tx-outer");
      recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: "outer" });
      assert.throws(
        () =>
          withTransaction(() => {
            addGroup("tx-inner");
            recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: "inner" });
            throw new Error("inner failed");
          }),
        /inner failed/,
      );
    });
    const names = (getDb().prepare(`SELECT name FROM groups`).all() as { name: string }[]).map((g) => g.name);
    assert.ok(names.includes("tx-outer"));
    assert.ok(!names.includes("tx-inner"));
    assert.equal(count(), entries + 1);
    assert.equal(rows().at(-1)?.summary, "outer");
  });

  it("nests: an outer failure undoes a completed inner transaction", () => {
    const entries = count();
    assert.throws(() =>
      withTransaction(() => {
        withTransaction(() => recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: "inner ok" }));
        throw new Error("outer failed");
      }),
    );
    assert.equal(count(), entries);
  });

  it("rejects an async callback and recovers", async () => {
    const entries = count();
    assert.throws(
      () =>
        withTransaction((async () => {
          recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: "async" });
        }) as unknown as () => void),
      /synchronous/,
    );
    assert.equal(count(), entries, "the work done before the check is rolled back");
    // The connection is usable and not stuck inside a transaction.
    assert.equal(getDb().isTransaction, false);
    withTransaction(() => recordAudit({ actor: SYSTEM_ACTOR, action: "group.create", summary: "after" }));
    assert.equal(count(), entries + 1);
  });
});

describe("afterCommit", () => {
  it("runs immediately outside a transaction", () => {
    let ran = false;
    afterCommit(() => (ran = true));
    assert.equal(ran, true);
  });

  it("runs after the outermost commit, not before", () => {
    const order: string[] = [];
    withTransaction(() => {
      afterCommit(() => order.push("after"));
      withTransaction(() => afterCommit(() => order.push("after-inner")));
      order.push("body");
    });
    assert.deepEqual(order, ["body", "after", "after-inner"]);
  });

  it("never runs when the transaction rolls back", () => {
    let ran = false;
    assert.throws(() =>
      withTransaction(() => {
        afterCommit(() => (ran = true));
        throw new Error("no");
      }),
    );
    assert.equal(ran, false);
  });

  it("drops callbacks queued inside a savepoint that rolled back", () => {
    const ran: string[] = [];
    withTransaction(() => {
      afterCommit(() => ran.push("kept"));
      assert.throws(() =>
        withTransaction(() => {
          afterCommit(() => ran.push("dropped"));
          throw new Error("inner");
        }),
      );
    });
    assert.deepEqual(ran, ["kept"]);
  });
});

describe("accounts", () => {
  it("creates a user and their roles atomically", async () => {
    await createUser({ username: "dupe", password: "correct horse battery", roles: ["Member"] });
    const users = () => (getDb().prepare(`SELECT COUNT(*) AS c FROM users`).get() as { c: number }).c;
    const [before, entries] = [users(), count()];
    assert.throws(
      () =>
        withTransaction(() => {
          insertUser({ username: "dupe", passwordHash: "x", roles: ["Reviewer"] });
          recordAudit({ actor: SYSTEM_ACTOR, action: "user.create", summary: "dupe" });
        }),
      /UNIQUE constraint/,
    );
    assert.equal(users(), before);
    assert.equal(count(), entries);
  });

  it("reports why a sign-in failed", async () => {
    const user = await createUser({ username: "signin", password: "correct horse battery", roles: ["Member"] });

    const ok = await checkCredentials("signin", "correct horse battery");
    assert.equal(ok.ok, true);

    const wrong = await checkCredentials("signin", "nope");
    assert.deepEqual(wrong, { ok: false, reason: "wrong_password", userId: user.id, username: "signin" });

    const unknown = await checkCredentials("nobody-here", "whatever");
    assert.deepEqual(unknown, { ok: false, reason: "unknown_user", userId: null, username: null });

    setUserActive(user.id, false);
    const inactive = await checkCredentials("signin", "correct horse battery");
    assert.deepEqual(inactive, { ok: false, reason: "inactive_account", userId: user.id, username: "signin" });
  });
});

describe("the naming scheme", () => {
  it("gives every action a known category", () => {
    for (const [action, category] of Object.entries({ ...AUDIT_ACTIONS, ...RESERVED_AUDIT_ACTIONS })) {
      assert.ok((AUDIT_CATEGORIES as readonly string[]).includes(category), `${action} -> ${category}`);
      assert.match(action, /^[a-z]+\.[a-z_]+$/, `${action} should be <subject>.<verb>`);
    }
    assert.equal(auditCategoryFor("record.view"), "View");
    assert.equal(auditCategoryFor("audit.export"), "Admin");
  });
});
