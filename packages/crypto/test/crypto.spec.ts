import { describe, expect, it } from "vitest";
import {
  decryptText,
  encryptText,
  hashPassword,
  sha256Hex,
  signJwt,
  verifyJwt,
  verifyPassword,
} from "../src/index";

const MASTER_KEY = Buffer.alloc(32, 7).toString("base64");
const JWT_SECRET = "test-secret-at-least-32-characters-long-xx";

describe("AES-256-GCM credential encryption", () => {
  it("round-trips plaintext", () => {
    const encrypted = encryptText("oauth-token-value", MASTER_KEY);
    expect(decryptText(encrypted, MASTER_KEY)).toBe("oauth-token-value");
  });

  it("uses a fresh IV per encryption", () => {
    const a = encryptText("same", MASTER_KEY);
    const b = encryptText("same", MASTER_KEY);
    expect(a.iv).not.toBe(b.iv);
    expect(a.cipherText).not.toBe(b.cipherText);
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptText("secret", MASTER_KEY);
    const tampered = { ...encrypted, cipherText: Buffer.from("tampered-bytes").toString("base64") };
    expect(() => decryptText(tampered, MASTER_KEY)).toThrow();
  });

  it("rejects a wrong master key", () => {
    const encrypted = encryptText("secret", MASTER_KEY);
    const otherKey = Buffer.alloc(32, 9).toString("base64");
    expect(() => decryptText(encrypted, otherKey)).toThrow();
  });
});

describe("password hashing (scrypt)", () => {
  it(
    "verifies the correct password and rejects a wrong one",
    async () => {
      const hash = await hashPassword("correct horse battery staple");
      expect(hash.startsWith("scrypt$")).toBe(true);
      await expect(verifyPassword("correct horse battery staple", hash)).resolves.toBe(true);
      await expect(verifyPassword("wrong password", hash)).resolves.toBe(false);
    },
    30_000,
  );

  it("rejects malformed stored hashes", async () => {
    await expect(verifyPassword("anything", "not-a-hash")).resolves.toBe(false);
  });
});

describe("HS256 JWT", () => {
  it("round-trips claims", () => {
    const token = signJwt({ sub: "user-1", type: "access", sid: "s1" }, JWT_SECRET, 900, 1_700_000_000);
    const claims = verifyJwt(token, JWT_SECRET, "access", 1_700_000_100);
    expect(claims.sub).toBe("user-1");
    expect(claims.sid).toBe("s1");
  });

  it("rejects expired, wrong-type and tampered tokens", () => {
    const token = signJwt({ sub: "user-1", type: "refresh" }, JWT_SECRET, 60, 1_700_000_000);
    expect(() => verifyJwt(token, JWT_SECRET, "refresh", 1_700_000_999)).toThrow("expired");
    expect(() => verifyJwt(token, JWT_SECRET, "access", 1_700_000_010)).toThrow("type");
    const [h, p] = token.split(".");
    expect(() => verifyJwt(`${h}.${p}.invalidsignature`, JWT_SECRET, "refresh", 1_700_000_010)).toThrow();
  });
});

describe("sha256Hex", () => {
  it("is deterministic and hex-encoded", () => {
    expect(sha256Hex("abc")).toBe(sha256Hex("abc"));
    expect(sha256Hex("abc")).toMatch(/^[0-9a-f]{64}$/);
  });
});
