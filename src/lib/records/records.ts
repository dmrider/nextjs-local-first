import { randomUUID } from "node:crypto";
import { getDb, withTransaction } from "@/lib/db/client";
import { recordAudit, userActor } from "@/lib/audit/audit";
import { blindIndex, decryptField, encryptField, normaliseEmail } from "@/lib/crypto/fields";
import { loadPack } from "@/lib/config-pack/pack";

// An example domain module that uses the other parts together: each change and its audit entry in one
// transaction, an encrypted field with a blind index, and the configuration pack's hash stored with the
// output it shaped. Replace it with your app's own. Callers check the permission first
// (requirePermission("record.create") and so on); these functions do not.

export interface RecordRow {
  id: string;
  title: string;
  email_enc: string | null;
  email_index: string | null;
  status: "draft" | "approved";
  created_by: string;
  created_at: string;
  config_pack_sha256: string | null;
}

type Actor = { id: string; username: string };

export class DuplicateEmailError extends Error {
  constructor() {
    super("Another record already has this email.");
    this.name = "DuplicateEmailError";
  }
}

export function getRecord(id: string): RecordRow | undefined {
  return getDb().prepare(`SELECT * FROM records WHERE id = ?`).get(id) as RecordRow | undefined;
}

/** Finds a record by email without decrypting any: through the blind index. */
export function findRecordByEmail(email: string): RecordRow | undefined {
  return getDb().prepare(`SELECT * FROM records WHERE email_index = ?`).get(blindIndex(normaliseEmail(email))) as
    | RecordRow
    | undefined;
}

/** The email, decrypted. Only for showing it to someone allowed to see the record. */
export function recordEmail(record: RecordRow): string | null {
  return record.email_enc ? decryptField(record.email_enc) : null;
}

export function createRecord(actor: Actor, params: { title: string; email?: string }): RecordRow {
  const id = randomUUID();
  const email = params.email?.trim() ? params.email : null;
  const index = email ? blindIndex(normaliseEmail(email)) : null;
  return withTransaction(() => {
    if (index && getDb().prepare(`SELECT 1 FROM records WHERE email_index = ?`).get(index)) throw new DuplicateEmailError();
    getDb()
      .prepare(`INSERT INTO records (id, title, email_enc, email_index, created_by) VALUES (?, ?, ?, ?, ?)`)
      .run(id, params.title, email ? encryptField(email) : null, index, actor.id);
    // Ids and flags only: the title and the email are typed by a person and stay out of the permanent log.
    recordAudit({
      actor: userActor(actor),
      action: "record.create",
      summary: "Created a record",
      subject: { type: "record", id },
      scopeId: id,
      details: { has_email: email !== null },
    });
    return getRecord(id)!;
  });
}

/** Approves a draft and stores the hash of the pack it was approved under. */
export function approveRecord(actor: Actor, id: string): RecordRow {
  const pack = loadPack(); // outside the transaction: it reads files
  return withTransaction(() => {
    const record = getRecord(id);
    if (!record) throw new Error("No such record.");
    if (record.status !== "draft") throw new Error("Only a draft can be approved.");
    getDb()
      .prepare(`UPDATE records SET status = 'approved', config_pack_sha256 = ? WHERE id = ?`)
      .run(pack.sha256, id);
    recordAudit({
      actor: userActor(actor),
      action: "record.approve",
      summary: "Approved a record",
      subject: { type: "record", id },
      scopeId: id,
      details: { config_pack_sha256: pack.sha256 },
    });
    return getRecord(id)!;
  });
}
