import { createHmac, timingSafeEqual } from "node:crypto";
import { getDb } from "@/lib/db/client";

// The audit log's hash chain.
//
// Every entry stores `prev_hash` (the previous entry's `entry_hash`) and its own
// `entry_hash`, an HMAC over the previous hash and the entry's fields. Changing,
// removing or reordering an entry breaks every hash after it, which
// verifyAuditChain() finds. The HMAC key is derived from SESSION_SECRET, which
// lives in `.env` and not in the database, so someone who only has the SQLite
// file can edit an entry but cannot recompute the hashes to hide it.
//
// What it does not catch: deleting the newest entries (nothing after them points
// back), or someone who has both the database and `.env`. Entries from before the
// chain was added have no hash; they are counted, not verified.

/** The fields an entry hash covers: everything but the id, which the database assigns. */
export interface ChainedFields {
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

function chainKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET is missing or too short (need >= 32 chars). Set it in .env.");
  }
  return createHmac("sha256", secret).update("audit-chain-v1").digest();
}

export function computeEntryHash(prevHash: string, fields: ChainedFields): string {
  // A JSON array keeps field boundaries unambiguous, so "ab"+"c" and "a"+"bc" cannot collide.
  const canonical = JSON.stringify([
    fields.occurred_at,
    fields.actor_user_id,
    fields.actor_label,
    fields.category,
    fields.action,
    fields.subject_type,
    fields.subject_id,
    fields.scope_id,
    fields.summary,
    fields.details_json,
  ]);
  return createHmac("sha256", chainKey()).update(prevHash).update("\n").update(canonical).digest("hex");
}

/** The hash the next entry must point back to ("" when nothing is chained yet). Call inside the transaction that inserts. */
export function lastEntryHash(): string {
  const last = getDb().prepare(`SELECT entry_hash FROM audit_log ORDER BY id DESC LIMIT 1`).get() as
    | { entry_hash: string | null }
    | undefined;
  return last?.entry_hash ?? "";
}

export interface ChainReport {
  /** True when every chained entry is intact. An empty log, or one with only old entries, is ok. */
  ok: boolean;
  total: number;
  /** Entries with a hash that were checked. */
  chained: number;
  /** Old entries from before the chain existed; not verifiable. */
  unchained: number;
  /** The first entry that fails, with the reason. */
  firstBad?: { id: number; reason: string };
}

interface ChainRow extends ChainedFields {
  id: number;
  prev_hash: string | null;
  entry_hash: string | null;
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Recomputes the whole chain, oldest first. */
export function verifyAuditChain(): ChainReport {
  const report: ChainReport = { ok: true, total: 0, chained: 0, unchained: 0 };
  let expectedPrev = "";
  let chainStarted = false;

  const rows = getDb().prepare(`SELECT * FROM audit_log ORDER BY id`).iterate() as Iterable<unknown>;
  for (const value of rows) {
    const row = value as ChainRow;
    report.total++;

    if (row.entry_hash === null) {
      if (chainStarted) {
        report.ok = false;
        report.firstBad ??= { id: row.id, reason: "an entry after the chain began has no hash" };
      } else {
        report.unchained++;
      }
      continue;
    }

    chainStarted = true;
    report.chained++;
    if (row.prev_hash === null || !sameHash(row.prev_hash, expectedPrev)) {
      report.ok = false;
      report.firstBad ??= { id: row.id, reason: "it does not follow the entry before it (an entry was removed or reordered)" };
    } else if (!sameHash(row.entry_hash, computeEntryHash(row.prev_hash, row))) {
      report.ok = false;
      report.firstBad ??= { id: row.id, reason: "its contents were changed after it was written" };
    }
    // Carry on from what this row claims, so one edit is reported once and not on every later row.
    expectedPrev = row.entry_hash;
  }
  return report;
}
