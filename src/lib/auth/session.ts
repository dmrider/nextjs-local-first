import { SignJWT, jwtVerify, type JWTPayload } from "jose";

// `jose` (not iron-session or next-auth): pure JS and WebCrypto, no native
// addon, and works in both the Node and Edge runtimes, so a proxy can verify
// a session cookie without pulling in Node-only APIs.
export const SESSION_COOKIE_NAME = "app_session";
// 8 hours. "Keep me signed in" only decides whether the cookie outlives the
// browser (without it the cookie is a session cookie); the token itself never
// lasts longer than this either way.
export const SESSION_TTL_SECONDS = 60 * 60 * 8;

export interface SessionPayload extends JWTPayload {
  userId: string;
  username: string;
}

function getSecretKey(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "SESSION_SECRET is missing or too short (need >= 32 chars). Set it in .env.",
    );
  }
  return new TextEncoder().encode(secret);
}

export async function createSessionToken(
  payload: Pick<SessionPayload, "userId" | "username">,
): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(getSecretKey());
}

export async function verifySessionToken(
  token: string,
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey());
    if (typeof payload.userId !== "string" || typeof payload.username !== "string") {
      return null;
    }
    return payload as SessionPayload;
  } catch {
    return null; // expired, malformed, or bad signature
  }
}

/**
 * False for a session issued before the account's last password change or
 * reset (`users.password_changed_at`, Unix seconds), so changing a password
 * ends every other session. A token issued in the same second as the change
 * is still valid, which is what lets the person who just changed it carry on.
 */
export function sessionIsCurrent(issuedAt: number | undefined, passwordChangedAt: number): boolean {
  if (passwordChangedAt <= 0) return true;
  return typeof issuedAt === "number" && issuedAt >= passwordChangedAt;
}
