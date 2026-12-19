// Runs against a throwaway SQLite file. The triggers that protect audit_log from
// the app are dropped in some tests on purpose: that is what someone with the
// database file could do, and the chain exists to make it visible.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(os.tmpdir(), "local-first-chain-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");
const SECRET = "test-session-secret-test-session-secret";
process.env.SESSION_SECRET = SECRET;

const { runMigrations } = await import("@/lib/db/migrate");
const { getDb, withTransaction } = await import("@/lib/db/client");
const { recordAudit, SYSTEM_ACTOR, userActor } = await import("@/lib/audit/audit");
const { verifyAuditChain, computeEntryHash } = await import("@/lib/audit/chain");
const { recordView, VIEW_WINDOW_MS } = await import("@/lib/audit/views");

interface Row {
  id: number;
  action: string;
  actor_label: string;
  subject_type: string | null;
  subject_id: string | null;
  scope_id: string | null;
  prev_hash: string | null;
  entry_hash: string | null;
}
const rows = () => getDb().prepare(`SELECT * FROM audit_log ORDER BY id`).all() as unknown as Row[];

const dropTriggers = () => {
  getDb().exec(`DROP TRIGGER IF EXISTS audit_log_no_update; DROP TRIGGER IF EXISTS audit_log_no_delete;`);
};

/** Starts each test from an empty log. Only possible because the triggers are dropped, as for someone with file access. */
function freshLog() {
  dropTriggers();
  getDb().exec(`DELETE FROM audit_log`);
}
const write = (n: number) => {
  for (let i = 1; i <= n; i++) {
    recordAudit({ actor: SYSTEM_ACTOR, action: "record.create", summary: `entry ${i}`, details: { n: i } });
  }
};

before(() => runMigrations());
after(() => {
  getDb().close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("the audit hash chain", () => {
  it("chains every new entry to the one before it", () => {
    freshLog();
    write(3);
    const [a, b, c] = rows();
    assert.equal(a.prev_hash, "");
    assert.match(a.entry_hash!, /^[0-9a-f]{64}$/);
    assert.equal(b.prev_hash, a.entry_hash);
    assert.equal(c.prev_hash, b.entry_hash);
    assert.deepEqual(verifyAuditChain(), { ok: true, total: 3, chained: 3, unchained: 0 });
  });

  it("is intact for an empty log", () => {
    freshLog();
    assert.deepEqual(verifyAuditChain(), { ok: true, total: 0, chained: 0, unchained: 0 });
  });

  it("stays intact when entries are written inside a transaction, and when it rolls back", () => {
    freshLog();
    write(1);
    withTransaction(() => {
      recordAudit({ actor: SYSTEM_ACTOR, action: "record.approve", summary: "kept" });
    });
    assert.throws(() =>
      withTransaction(() => {
        recordAudit({ actor: SYSTEM_ACTOR, action: "record.approve", summary: "undone" });
        throw new Error("fail after the entry");
      }),
    );
    write(1);
    assert.equal(rows().length, 3);
    assert.equal(verifyAuditChain().ok, true);
  });

  it("finds an entry whose contents were changed, and says which", () => {
    freshLog();
    write(5);
    const target = rows()[2];
    getDb().prepare(`UPDATE audit_log SET summary = 'rewritten' WHERE id = ?`).run(target.id);
    const report = verifyAuditChain();
    assert.equal(report.ok, false);
    assert.equal(report.firstBad?.id, target.id);
    assert.match(report.firstBad!.reason, /changed/);
  });

  it("finds an entry that was removed from the middle", () => {
    freshLog();
    write(5);
    const removed = rows()[1];
    getDb().prepare(`DELETE FROM audit_log WHERE id = ?`).run(removed.id);
    const report = verifyAuditChain();
    assert.equal(report.ok, false);
    assert.equal(report.firstBad?.id, rows()[1].id); // the entry that used to follow it
    assert.match(report.firstBad!.reason, /removed or reordered/);
  });

  it("cannot be repaired by someone who recomputes the hashes without the key", () => {
    freshLog();
    write(3);
    const target = rows()[1];
    getDb().prepare(`UPDATE audit_log SET summary = 'rewritten' WHERE id = ?`).run(target.id);

    // The attacker has the file but not .env, so they use some other secret.
    process.env.SESSION_SECRET = "an-attacker-guess-an-attacker-guess-0123";
    const fixed = rows();
    let prev = fixed[0].entry_hash!;
    for (const row of fixed.slice(1)) {
      const full = getDb().prepare(`SELECT * FROM audit_log WHERE id = ?`).get(row.id) as never;
      const hash = computeEntryHash(prev, full);
      getDb().prepare(`UPDATE audit_log SET prev_hash = ?, entry_hash = ? WHERE id = ?`).run(prev, hash, row.id);
      prev = hash;
    }
    process.env.SESSION_SECRET = SECRET;

    assert.equal(verifyAuditChain().ok, false);
  });

  it("does not notice the newest entries being deleted (a known limit)", () => {
    freshLog();
    write(4);
    getDb().prepare(`DELETE FROM audit_log WHERE id = (SELECT MAX(id) FROM audit_log)`).run();
    assert.equal(verifyAuditChain().ok, true, "nothing after the last entry points back at it");
  });

  it("counts entries from before the chain as unchained, and checks everything after", () => {
    freshLog();
    getDb()
      .prepare(
        `INSERT INTO audit_log (actor_label, category, action, summary) VALUES ('old', 'Record', 'record.create', 'before the chain')`,
      )
      .run();
    write(2);
    assert.deepEqual(verifyAuditChain(), { ok: true, total: 3, chained: 2, unchained: 1 });
  });

  it("flags an unhashed entry that appears after the chain began", () => {
    freshLog();
    write(2);
    getDb()
      .prepare(`INSERT INTO audit_log (actor_label, category, action, summary) VALUES ('x', 'Record', 'record.create', 'slipped in')`)
      .run();
    const report = verifyAuditChain();
    assert.equal(report.ok, false);
    assert.match(report.firstBad!.reason, /no hash/);
  });

  it("refuses to write when the secret is missing, instead of writing an unkeyed hash", () => {
    freshLog();
    process.env.SESSION_SECRET = "";
    assert.throws(() => write(1), /SESSION_SECRET/);
    process.env.SESSION_SECRET = SECRET;
    assert.equal(rows().length, 0);
  });
});

describe("recording that a record was viewed", () => {
  const user = { id: "u1", username: "kim" };
  const other = { id: "u2", username: "sam" };
  const views = () => rows().filter((r) => r.action === "record.view");
  const open = (who: typeof user, id: string, at?: Date, type: "record" | "user" = "record") =>
    recordView({ user: who, subject: { type, id }, scopeId: "p1", now: at });

  it("writes an entry with ids only", () => {
    freshLog();
    open(user, "p1");
    const [row] = views();
    assert.equal(row.actor_label, "kim");
    assert.equal(row.subject_type, "record");
    assert.equal(row.subject_id, "p1");
    assert.equal(row.scope_id, "p1");
    assert.equal(verifyAuditChain().ok, true);
  });

  it("logs a refresh of the same record only once within the window", () => {
    freshLog();
    const t0 = new Date();
    open(user, "p1", t0);
    open(user, "p1", new Date(t0.getTime() + 60_000));
    open(user, "p1", new Date(t0.getTime() + VIEW_WINDOW_MS - 1000));
    assert.equal(views().length, 1);
  });

  it("logs again after the window has passed", () => {
    freshLog();
    const t0 = new Date();
    open(user, "p1", t0);
    // The first entry is stamped with the real clock, so the second view must be later than that plus the window.
    open(user, "p1", new Date(t0.getTime() + VIEW_WINDOW_MS + 5000));
    assert.equal(views().length, 2);
  });

  it("logs a different person, or a different record, separately", () => {
    freshLog();
    open(user, "p1");
    open(other, "p1");
    open(user, "p2");
    open(user, "d1", undefined, "user");
    assert.equal(views().length, 4);
  });

  it("is part of the same chain as every other entry", () => {
    freshLog();
    write(1);
    open(user, "p1");
    recordAudit({ actor: userActor(user), action: "audit.export", summary: "exported" });
    assert.equal(rows().length, 3);
    assert.equal(verifyAuditChain().ok, true);
  });
});
