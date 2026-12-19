import { randomInt } from "node:crypto";

// No 0/O, 1/l/I or other look-alikes: the Admin reads this out or writes it down.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/**
 * A random one-time password for an Admin's reset, as three groups of four
 * ("kqmv-7xrt-2hpz"): 12 characters from a 31-letter alphabet is about 59 bits,
 * and it only has to last until the person signs in and chooses their own.
 */
export function generateTemporaryPassword(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8, 12)].map((group) => group.join("")).join("-");
}
