import { getDb, withTransaction } from "@/lib/db/client";
import { recordAudit, userActor } from "@/lib/audit/audit";
import type { AuditSubjectType } from "@/lib/audit/events";

// Logging that a record was opened, for apps that must answer "who looked at this".
//
// A page render is not a click: a refresh, a form submit that revalidates the page, or a prefetch all
// render it again. So a person opening the same record again within VIEW_WINDOW_MS is not logged a second
// time. The entry holds ids only, like every entry: which person, which record.

export const VIEW_WINDOW_MS = 10 * 60 * 1000;

/** Records that `user` opened a record. Call from a page, after the record is known to exist and the permission was checked. */
export function recordView(params: {
  user: { id: string; username: string };
  subject: { type: AuditSubjectType; id: string };
  scopeId?: string | null;
  now?: Date;
}): void {
  const now = params.now ?? new Date();
  const since = new Date(now.getTime() - VIEW_WINDOW_MS).toISOString();
  // One transaction, so two renders at once cannot both pass the check.
  withTransaction(() => {
    const recent = getDb()
      .prepare(
        `SELECT 1 FROM audit_log
          WHERE action = 'record.view' AND actor_user_id = ? AND subject_type = ? AND subject_id = ? AND occurred_at >= ?
          LIMIT 1`,
      )
      .get(params.user.id, params.subject.type, params.subject.id, since);
    if (recent) return;
    recordAudit({
      actor: userActor(params.user),
      action: "record.view",
      summary: `Viewed a ${params.subject.type}`,
      subject: params.subject,
      scopeId: params.scopeId ?? null,
    });
  });
}
