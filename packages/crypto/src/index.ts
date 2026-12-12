import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
interface ScryptOptions {
  N?: number;
  r?: number;
  p?: number;
  maxmem?: number;
}

/** Promise wrapper around callback-style `scrypt` with full options typing. */
function scrypt(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived as Buffer);
    });
  });
}

/**
 * Cryptographic primitives for the platform (ADR-009).
 * - Credentials at rest: AES-256-GCM (`encryptText` / `decryptText`).
 * - Passwords: scrypt with a per-password random salt (`hashPassword` / `verifyPassword`).
 * - Tokens: HS256 JWTs implemented on `node:crypto` (`signJwt` / `verifyJwt`) to avoid
 *   extra dependencies and native-build risk.
 */

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;

/** Hashes a password with scrypt and returns a self-describing `scrypt$N$r$p$salt$hash` string. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = (await scrypt(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  })) as Buffer;
  return ["scrypt", SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString("base64"), derived.toString("base64")].join("$");
}

/** Constant-time verification of a password against a `hashPassword` value. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nRaw, rRaw, pRaw, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const n = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(hashB64, "base64");
  if (expected.length === 0) return false;
  const derived = (await scrypt(password, salt, expected.length, { N: n, r, p })) as Buffer;
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export interface EncryptedText {
  /** Base64 ciphertext. */
  cipherText: string;
  /** Base64 initialization vector (unique per encryption). */
  iv: string;
  /** Base64 GCM authentication tag. */
  authTag: string;
}

function resolveMasterKey(masterKeyBase64: string): Buffer {
  const key = Buffer.from(masterKeyBase64, "base64");
  if (key.length !== 32) {
    throw new Error("ENCRYPTION_MASTER_KEY must be base64-encoded 32 bytes (AES-256)");
  }
  return key;
}

/** Encrypts UTF-8 text with AES-256-GCM. `masterKeyBase64` is base64 for 32 raw bytes. */
export function encryptText(plaintext: string, masterKeyBase64: string): EncryptedText {
  const key = resolveMasterKey(masterKeyBase64);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const cipherText = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    cipherText: cipherText.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
  };
}

/** Decrypts a value produced by `encryptText`; throws on tampering or wrong key. */
export function decryptText(encrypted: EncryptedText, masterKeyBase64: string): string {
  const key = resolveMasterKey(masterKeyBase64);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(encrypted.iv, "base64"));
  decipher.setAuthTag(Buffer.from(encrypted.authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted.cipherText, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** SHA-256 fingerprint (hex) — suitable for storing token hashes (e.g. refresh sessions). */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export interface JwtClaims {
  /** Subject (user id). */
  sub: string;
  /** Token kind discriminator. */
  type: "access" | "refresh";
  /** Session id (Session row) the token is bound to, when applicable. */
  sid?: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

/** Signs HS256 JWT claims; `ttlSeconds` bounds validity from `nowSeconds`. */
export function signJwt(
  claims: Omit<JwtClaims, "iat" | "exp">,
  secret: string,
  ttlSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload: JwtClaims = { ...claims, iat: nowSeconds, exp: nowSeconds + ttlSeconds };
  const body = `${header}.${base64UrlEncode(JSON.stringify(payload))}`;
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

/**
 * Verifies signature, expiry and token type.
 * @throws Error with a stable message on any failure (never returns untrusted claims).
 */
export function verifyJwt(
  token: string,
  secret: string,
  expectedType: "access" | "refresh",
  nowSeconds: number = Math.floor(Date.now() / 1000),
): JwtClaims {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed token");
  const [headerB64, payloadB64, signatureB64] = parts as [string, string, string];
  const expected = createHmac("sha256", secret).update(`${headerB64}.${payloadB64}`).digest();
  const actual = base64UrlDecode(signatureB64);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("Invalid token signature");
  }
  let header: { alg?: string };
  let payload: JwtClaims;
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString("utf8")) as { alg?: string };
    payload = JSON.parse(base64UrlDecode(payloadB64).toString("utf8")) as JwtClaims;
  } catch {
    throw new Error("Malformed token payload");
  }
  if (header.alg !== "HS256") throw new Error("Unsupported token algorithm");
  if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) throw new Error("Token expired");
  if (payload.type !== expectedType) throw new Error("Unexpected token type");
  if (typeof payload.sub !== "string" || payload.sub.length === 0) throw new Error("Missing token subject");
  return payload;
}
