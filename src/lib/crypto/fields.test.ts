import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { blindIndex, decryptField, encryptField, normaliseEmail } from "@/lib/crypto/fields";

const KEY = randomBytes(32).toString("hex");
process.env.FIELD_ENCRYPTION_KEY = KEY;

describe("encrypted fields", () => {
  it("round-trips, with a different ciphertext every time", () => {
    const a = encryptField("someone@example.com");
    const b = encryptField("someone@example.com");
    assert.notEqual(a, b, "a random IV per call");
    assert.ok(!a.includes("someone"));
    assert.equal(decryptField(a), "someone@example.com");
    assert.equal(decryptField(encryptField("")), "");
    assert.equal(decryptField(encryptField("ünïcødé ✓")), "ünïcødé ✓");
  });

  it("refuses a changed ciphertext", () => {
    const raw = Buffer.from(encryptField("a value"), "base64");
    raw[raw.length - 1] ^= 1;
    assert.throws(() => decryptField(raw.toString("base64")));
  });

  it("refuses to decrypt with another key", () => {
    const stored = encryptField("a value");
    process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    try {
      assert.throws(() => decryptField(stored));
    } finally {
      process.env.FIELD_ENCRYPTION_KEY = KEY;
    }
  });

  it("refuses a missing or malformed key", () => {
    for (const bad of ["", "abc", "z".repeat(64)]) {
      process.env.FIELD_ENCRYPTION_KEY = bad;
      assert.throws(() => encryptField("x"), /FIELD_ENCRYPTION_KEY/);
    }
    process.env.FIELD_ENCRYPTION_KEY = KEY;
  });
});

describe("the blind index", () => {
  it("is deterministic, keyed, and matches once normalised", () => {
    assert.equal(blindIndex("a@example.com"), blindIndex("a@example.com"));
    assert.notEqual(blindIndex("a@example.com"), blindIndex("b@example.com"));
    assert.notEqual(blindIndex(" A@Example.com"), blindIndex("a@example.com"), "not normalised: no match");
    assert.equal(blindIndex(normaliseEmail(" A@Example.com")), blindIndex(normaliseEmail("a@example.com")));
  });

  it("changes with the key, and never equals a plain hash of the value", async () => {
    const { createHash } = await import("node:crypto");
    const index = blindIndex("a@example.com");
    assert.notEqual(index, createHash("sha256").update("a@example.com").digest("hex"));
    process.env.FIELD_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    try {
      assert.notEqual(blindIndex("a@example.com"), index);
    } finally {
      process.env.FIELD_ENCRYPTION_KEY = KEY;
    }
  });
});
