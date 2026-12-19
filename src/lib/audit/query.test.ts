// Runs against a throwaway SQLite file.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(os.tmpdir(), "local-first-auditq-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");
process.env.SESSION_SECRET = "test-session-secret-test-session-secret";

const { runMigrations } = await import("@/lib/db/migrate");
const { getDb } = await import("@/lib/db/client");
const { recordAudit, SYSTEM_ACTOR } = await import("@/lib/audit/audit");
const { auditRowsToCsv, listAuditActors, listAuditEntries, listAuditEntriesForExport, parseAuditFilters } = await import(
  "@/lib/audit/query"
);

before(() => {
  runMigrations();
  recordAudit({ actor: { userId: "u1", label: "kim" }, action: "record.create", summary: "Created a record" });
  recordAudit({ actor: { userId: "u2", label: "sam" }, action: "record.view", summary: "Viewed a record" });
  recordAudit({ actor: { userId: "u1", label: "kim" }, action: "record.view", summary: "Viewed a record" });
  recordAudit({ actor: SYSTEM_ACTOR, action: "record.create", summary: 'says "hi", with a comma', details: { n: 1 } });
  recordAudit({ actor: { userId: null, label: "=cmd|' /C calc'!A0" }, action: "auth.sign_in_failed", summary: "Failed sign-in" });
});
after(() => {
  getDb().close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("reading the audit log", () => {
  it("lists newest first and pages with a cursor", () => {
    const first = listAuditEntries({}, { limit: 2 });
    assert.equal(first.length, 2);
    assert.ok(first[0].id > first[1].id);
    const next = listAuditEntries({}, { beforeId: first[1].id, limit: 10 });
    assert.ok(next.every((row) => row.id < first[1].id));
    assert.equal(first.length + next.length, listAuditEntries({}, { limit: 100 }).length);
  });

  it("filters by user and by category, together", () => {
    assert.deepEqual(listAuditEntries({ actor: "kim" }, { limit: 10 }).map((r) => r.action).sort(), ["record.create", "record.view"]);
    assert.equal(listAuditEntries({ category: "View" }, { limit: 10 }).length, 2);
    assert.equal(listAuditEntries({ actor: "kim", category: "View" }, { limit: 10 }).length, 1);
  });

  it("lists who appears in the log", () => {
    assert.ok(listAuditActors().includes("kim"));
    assert.ok(listAuditActors().includes("system"));
  });

  it("ignores an unknown category and a blank user in the query string", () => {
    assert.deepEqual(parseAuditFilters({ user: "  ", category: "Bogus" }), {});
    assert.deepEqual(parseAuditFilters({ user: " kim ", category: "View" }), { actor: "kim", category: "View" });
  });
});

describe("the CSV export", () => {
  it("has a header, one line per entry, oldest first, and quotes commas and quotes", () => {
    const csv = auditRowsToCsv(listAuditEntriesForExport({}));
    const lines = csv.trimEnd().split("\r\n");
    assert.equal(lines[0], "id,occurred_at_utc,user,category,action,summary,subject_type,subject_id,scope_id,details");
    assert.equal(lines.length, 1 + 5);
    assert.ok(csv.includes('"says ""hi"", with a comma"'));
    assert.ok(Number(lines[1].split(",")[0]) < Number(lines[2].split(",")[0]));
  });

  it("stops a spreadsheet running a typed value as a formula", () => {
    const csv = auditRowsToCsv(listAuditEntriesForExport({ category: "Sign" }));
    assert.ok(csv.includes("'=cmd"), "a leading = is neutralised");
    assert.ok(!/(^|,)=cmd/m.test(csv));
  });
});
