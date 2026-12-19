// Runs against a throwaway SQLite file and the example configuration pack. The environment must be set
// before any module that reads src/lib/config.ts is imported, hence the dynamic imports.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(os.tmpdir(), "local-first-records-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");
process.env.SESSION_SECRET = "test-session-secret-test-session-secret";
process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.CONFIG_PACK_DIR = path.join(process.cwd(), "config", "packs", "example-shop");

const { runMigrations } = await import("@/lib/db/migrate");
const { getDb } = await import("@/lib/db/client");
const { createUser } = await import("@/lib/auth/users");
const { verifyAuditChain } = await import("@/lib/audit/chain");
const { loadPack } = await import("@/lib/config-pack/pack");
const { approveRecord, createRecord, DuplicateEmailError, findRecordByEmail, getRecord, recordEmail } = await import(
  "@/lib/records/records"
);

const entries = () => (getDb().prepare(`SELECT COUNT(*) AS c FROM audit_log`).get() as { c: number }).c;
let member: { id: string; username: string };

before(async () => {
  runMigrations();
  member = await createUser({ username: "member", password: "correct horse battery", roles: ["Member"] });
});
after(() => {
  getDb().close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("the example records", () => {
  it("store the email encrypted, find it by its blind index, and log ids only", () => {
    const before = entries();
    const record = createRecord(member, { title: "A first record", email: "Someone@Example.com" });
    assert.ok(record.email_enc && !record.email_enc.includes("omeone"));
    assert.equal(recordEmail(record), "Someone@Example.com");
    assert.equal(findRecordByEmail("  someone@example.com ")?.id, record.id);

    assert.equal(entries(), before + 1);
    const row = getDb().prepare(`SELECT * FROM audit_log ORDER BY id DESC LIMIT 1`).get() as Record<string, string>;
    assert.equal(row.action, "record.create");
    assert.equal(row.subject_id, record.id);
    assert.ok(!JSON.stringify(row).includes("omeone"), "no email in the log");
    assert.ok(!JSON.stringify(row).includes("A first record"), "no typed title in the log");
  });

  it("refuse a duplicate email, and write neither the record nor an entry", () => {
    createRecord(member, { title: "One", email: "dupe@example.com" });
    const [records, before] = [(getDb().prepare(`SELECT COUNT(*) AS c FROM records`).get() as { c: number }).c, entries()];
    assert.throws(() => createRecord(member, { title: "Two", email: " DUPE@example.com" }), DuplicateEmailError);
    assert.equal((getDb().prepare(`SELECT COUNT(*) AS c FROM records`).get() as { c: number }).c, records);
    assert.equal(entries(), before);
  });

  it("store the pack hash they were approved under", () => {
    const record = createRecord(member, { title: "To approve" });
    const approved = approveRecord(member, record.id);
    assert.equal(approved.status, "approved");
    assert.equal(approved.config_pack_sha256, loadPack().sha256);
    assert.throws(() => approveRecord(member, record.id), /Only a draft/);
    assert.equal(getRecord(record.id)?.status, "approved");
    assert.equal(verifyAuditChain().ok, true);
  });
});
