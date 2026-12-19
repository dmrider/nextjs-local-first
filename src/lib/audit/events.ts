// The naming scheme for audit entries, with an example list of events. Pure: no database, no Next.js, so
// it can be unit tested and imported anywhere.
//
// An entry has an `action` and a `category`:
// - `action` is `<subject>.<verb>` in lower snake case ("record.create", "user.roles_change"). It says
//   exactly what happened.
// - `category` is the coarse group a viewer filters by. It is derived from the action here, never passed
//   by the caller, so the two cannot drift.
//
// To add an event: add one line to AUDIT_ACTIONS, add a category only if no existing one fits, and call
// recordAudit() in the same transaction as the change. Nothing else needs to change. Replace the record.*
// events with your app's own.

export const AUDIT_CATEGORIES = [
  "Sign", //     signing in and out, including failed attempts
  "Security", // changes to who can do what, and password resets
  "Admin", //    users, groups and the audit log itself
  "Record", //   the app's own records
  "View", //     a record being opened
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_ACTIONS = {
  "auth.sign_in": "Sign",
  "auth.sign_in_failed": "Sign",
  "auth.sign_out": "Sign",
  // Five failed attempts in 15 minutes locked the account for 15 minutes.
  "auth.account_locked": "Security",

  "user.create": "Admin",
  "user.deactivate": "Admin",
  "user.reactivate": "Admin",
  "user.roles_change": "Security",
  "user.password_reset": "Security",
  // A person chose their own new password (the forced change after a reset).
  "user.password_change": "Security",

  "group.create": "Admin",
  "group.owner_add": "Admin",
  "group.owner_remove": "Admin",
  "group.member_add": "Admin",
  "group.member_remove": "Admin",

  "record.create": "Record",
  "record.approve": "Record",
  "record.delete": "Record",

  // A signed-in person opened a record. Written at most once per person and record per ten minutes
  // (src/lib/audit/views.ts), so a page refresh does not flood the log.
  "record.view": "View",

  // An Admin downloaded the audit log as CSV.
  "audit.export": "Admin",
} as const satisfies Record<string, AuditCategory>;

/**
 * Names claimed for later and not emitted yet. Add a name here to claim it before its call site exists,
 * and move it to AUDIT_ACTIONS when it is written.
 */
export const RESERVED_AUDIT_ACTIONS = {} as const satisfies Record<string, AuditCategory>;

const ALL_AUDIT_ACTIONS = { ...AUDIT_ACTIONS, ...RESERVED_AUDIT_ACTIONS };

export type AuditAction = keyof typeof ALL_AUDIT_ACTIONS;

export function auditCategoryFor(action: AuditAction): AuditCategory {
  return ALL_AUDIT_ACTIONS[action];
}

/** What an entry is about. */
export type AuditSubjectType = "user" | "group" | "record";
