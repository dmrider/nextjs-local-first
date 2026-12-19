import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

// Encrypted fields with a blind index. A sensitive value (a government id, an email, a phone number) is
// stored encrypted, with AES-256-GCM and a key from the environment, never from the database; beside it a
// blind index (a keyed hash of the normalised value) lets the app find duplicates and exact matches
// without decrypting anything. Decrypt only to show the value to someone allowed to see the record.
//
// Two subkeys are derived with HKDF from one master key, so "encrypt for storage" and "hash for
// indexing" never share key material although they share a root secret. Losing the master key loses
// every encrypted value: back it up apart from the database.

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function masterKey(): Buffer {
  const hex = process.env.FIELD_ENCRYPTION_KEY;
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("FIELD_ENCRYPTION_KEY is missing or not 32 bytes as 64 hex characters. Set it in .env.");
  }
  return Buffer.from(hex, "hex");
}

function deriveKey(info: string): Buffer {
  return Buffer.from(hkdfSync("sha256", masterKey(), Buffer.alloc(0), info, 32));
}

/** AES-256-GCM with a random IV per call; returns base64(iv || authTag || ciphertext). */
export function encryptField(plaintext: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", deriveKey("field-encryption"), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

/** Throws when the value was changed or was encrypted with another key: GCM checks it. */
export function decryptField(stored: string): string {
  const raw = Buffer.from(stored, "base64");
  const iv = raw.subarray(0, IV_LENGTH);
  const authTag = raw.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = raw.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey("field-encryption"), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/**
 * Deterministic HMAC-SHA256 under its own subkey: equal inputs give equal indexes. Pass the value
 * through the field's normaliser first, or "A-1 " and "a1" will not match.
 */
export function blindIndex(normalised: string): string {
  return createHmac("sha256", deriveKey("field-blind-index")).update(normalised).digest("hex");
}

/** An example normaliser for emails: trimmed and lower case. Write one per field. */
export function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}
