import { getDb, withTransaction } from "@/lib/db/client";
import { computeEntryHash, lastEntryHash } from "@/lib/audit/chain";
import { auditCategoryFor, type AuditAction, type AuditSubjectType } from "@/lib/audit/events";

// The only code that writes to audit_log. Keeping the write
// path in this one function is deliberate: the hash chain (chain.ts) is applied
// here and nowhere else.
//
// What goes in an entry. The log is permanent and cannot be edited, so nothing
// in it can ever be erased. Record ids, counts, states and usernames. Do not
// record personal names, government ids, contact details, uploaded filenames
// (they often contain a person's name) or free text typed by a user (notes,
// labels): put an id in the entry and let the record itself hold the text.

/** Who did it. Build one with userActor(), or use SYSTEM_ACTOR / cliActor(). */
export interface AuditActor {
  /** null for the system, the command line, and someone who is not a known user. */
  userId: string | null;
  /** Username snapshot, so the entry stays readable if the account changes. */
  label: string;
}

export function userActor(user: { id: string; username: string }): AuditActor {
  return { userId: user.id, label: user.username };
}

/** Work the app does on its own, such as finishing a background job. */
export const SYSTEM_ACTOR: AuditActor = { userId: null, label: "system" };

/** A maintenance script run by someone with access to the machine (seed-admin, reset-password). */
export function cliActor(script: string): AuditActor {
  return { userId: null, label: `cli:${script}` };
}

export interface AuditEntry {
  actor: AuditActor;
  action: AuditAction;
  /** One human-readable line, shown in the viewer. */
  summary: string;
  subject?: { type: AuditSubjectType; id: string };
  /** The record the history is grouped by (a customer, a project). Take it from the database, not from a request argument. */
  scopeId?: string | null;
  /** Structured extras; stored as JSON. */
  details?: Record<string, unknown>;
}

/**
 * Appends one entry and returns its id. Throws if the write fails, so a caller
 * inside withTransaction() rolls back the change it was recording: the change
 * and its entry succeed or fail together.
 *
 * It reads the previous entry's hash and inserts in one transaction, so two
 * writers cannot both chain to the same entry. Called inside a larger
 * transaction it joins it; called alone (a record view from a page render) it
 * opens its own.
 */
export function recordAudit(entry: AuditEntry): number {
  return withTransaction(() => {
    const fields = {
      occurred_at: new Date().toISOString(), // UTC with milliseconds, the same shape the column default writes
      actor_user_id: entry.actor.userId,
      actor_label: entry.actor.label,
      category: auditCategoryFor(entry.action),
      action: entry.action,
      subject_type: entry.subject?.type ?? null,
      subject_id: entry.subject?.id ?? null,
      scope_id: entry.scopeId ?? null,
      summary: entry.summary,
      details_json: entry.details ? JSON.stringify(entry.details) : null,
    };
    const prevHash = lastEntryHash();
    const result = getDb()
      .prepare(
        `INSERT INTO audit_log
           (occurred_at, actor_user_id, actor_label, category, action, subject_type, subject_id,
            scope_id, summary, details_json, prev_hash, entry_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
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
        prevHash,
        computeEntryHash(prevHash, fields),
      );
    return Number(result.lastInsertRowid);
  });
}
