import { getDb } from "@/lib/db/client";
import { AUDIT_CATEGORIES, type AuditCategory } from "@/lib/audit/events";

// Reading the audit log for an Admin viewer and the CSV export. Read-only;
// writing is recordAudit() alone.

export interface AuditFilters {
  /** Exact username (or `system`, `cli:<script>`). */
  actor?: string;
  category?: AuditCategory;
}

export interface AuditListRow {
  id: number;
  occurred_at: string;
  actor_label: string;
  category: string;
  action: string;
  summary: string;
  subject_type: string | null;
  subject_id: string | null;
  scope_id: string | null;
  details_json: string | null;
}

/** Turns query-string values into filters, dropping anything that is not a known category. */
export function parseAuditFilters(params: { user?: string; category?: string }): AuditFilters {
  const filters: AuditFilters = {};
  if (params.user?.trim()) filters.actor = params.user.trim();
  if (params.category && (AUDIT_CATEGORIES as readonly string[]).includes(params.category)) {
    filters.category = params.category as AuditCategory;
  }
  return filters;
}

function where(filters: AuditFilters, beforeId?: number): { sql: string; args: (string | number)[] } {
  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (filters.actor) {
    clauses.push("actor_label = ?");
    args.push(filters.actor);
  }
  if (filters.category) {
    clauses.push("category = ?");
    args.push(filters.category);
  }
  if (beforeId !== undefined) {
    clauses.push("id < ?");
    args.push(beforeId);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", args };
}

/** Newest first. Ask for one more than you show to know whether there is an older page. */
export function listAuditEntries(filters: AuditFilters, options: { beforeId?: number; limit: number }): AuditListRow[] {
  const { sql, args } = where(filters, options.beforeId);
  return getDb()
    .prepare(`SELECT * FROM audit_log ${sql} ORDER BY id DESC LIMIT ?`)
    .all(...args, options.limit) as unknown as AuditListRow[];
}

/** Everything that matches, oldest first, for the export. */
export function listAuditEntriesForExport(filters: AuditFilters): AuditListRow[] {
  const { sql, args } = where(filters);
  return getDb()
    .prepare(`SELECT * FROM audit_log ${sql} ORDER BY id ASC`)
    .all(...args) as unknown as AuditListRow[];
}

/** Everyone who appears in the log, for the "All users" filter. */
export function listAuditActors(): string[] {
  const rows = getDb().prepare(`SELECT DISTINCT actor_label FROM audit_log ORDER BY actor_label`).all() as {
    actor_label: string;
  }[];
  return rows.map((row) => row.actor_label);
}

function csvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  // A spreadsheet runs a cell that starts with = + - @ as a formula. Entries can carry
  // typed text (a username, for one), so neutralise it.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const CSV_COLUMNS = [
  "id",
  "occurred_at_utc",
  "user",
  "category",
  "action",
  "summary",
  "subject_type",
  "subject_id",
  "scope_id",
  "details",
] as const;

export function auditRowsToCsv(rows: AuditListRow[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.occurred_at,
        row.actor_label,
        row.category,
        row.action,
        row.summary,
        row.subject_type,
        row.subject_id,
        row.scope_id,
        row.details_json,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
