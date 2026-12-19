import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// scrypt is built into Node's own `crypto` module: no argon2 or bcrypt native addon to compile, so the
// app moves between Windows, macOS and Linux without a rebuild (the same reason as node:sqlite).
//
// Synchronous: at sign-in rates for a small team, blocking the event loop for the ~50-100 ms an scrypt
// call takes does not matter, and it sidesteps node:crypto's scrypt() promisify overload resolution being
// unreliable with an explicit params object. The functions stay async so a slower or off-thread hash can
// replace it without changing callers.
const KEY_LENGTH = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export async function hashPassword(plainPassword: string): Promise<string> {
  const salt = randomBytes(16);
  const derivedKey = scryptSync(plainPassword, salt, KEY_LENGTH, SCRYPT_PARAMS);

  const { N, r, p } = SCRYPT_PARAMS;
  return `scrypt$${N}$${r}$${p}$${salt.toString("hex")}$${derivedKey.toString("hex")}`;
}

export async function verifyPassword(plainPassword: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const [, nStr, rStr, pStr, saltHex, hashHex] = parts;
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }

  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  const derivedKey = scryptSync(plainPassword, salt, expected.length, { N, r, p });

  return derivedKey.length === expected.length && timingSafeEqual(derivedKey, expected);
}
