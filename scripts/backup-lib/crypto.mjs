/**
 * AES-256-GCM encrypt/decrypt for backup blobs.
 * BACKUP_ENCRYPTION_KEY: 32-byte key as base64, or 64-char hex, or passphrase (hashed).
 */
import crypto from "crypto";
import { gunzipSync, gzipSync } from "zlib";

const FORMAT_VERSION = 1;
const ALG = "aes-256-gcm";
const IV_BYTES = 12;

/** @returns {Buffer} */
export function resolveKey(raw) {
  if (!raw || !String(raw).trim()) {
    throw new Error("BACKUP_ENCRYPTION_KEY is required");
  }
  const s = String(raw).trim();
  if (/^[0-9a-fA-F]{64}$/.test(s)) {
    return Buffer.from(s, "hex");
  }
  try {
    const b = Buffer.from(s, "base64");
    if (b.length === 32) return b;
  } catch {
    /* fall through */
  }
  return crypto.createHash("sha256").update(s, "utf8").digest();
}

/**
 * @param {unknown} payload JSON-serializable backup body (before gzip)
 * @param {string} keyMaterial BACKUP_ENCRYPTION_KEY
 * @returns {Buffer} binary envelope
 */
export function encryptJsonPayload(payload, keyMaterial) {
  const key = resolveKey(keyMaterial);
  const iv = crypto.randomBytes(IV_BYTES);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const compressed = gzipSync(plaintext, { level: 9 });
  const cipher = crypto.createCipheriv(ALG, key, iv);
  const enc = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  const header = Buffer.from(
    JSON.stringify({ v: FORMAT_VERSION, alg: ALG, iv: iv.toString("base64"), tag: tag.toString("base64") }),
    "utf8",
  );
  return Buffer.concat([Buffer.from(`${header.length}\n`, "utf8"), header, enc]);
}

/**
 * @param {Buffer} blob from encryptJsonPayload
 * @param {string} keyMaterial
 * @returns {unknown}
 */
export function decryptJsonPayload(blob, keyMaterial) {
  const key = resolveKey(keyMaterial);
  const text = blob.toString("utf8");
  const nl = text.indexOf("\n");
  if (nl < 0) throw new Error("Invalid backup envelope");
  const headerLen = Number.parseInt(text.slice(0, nl), 10);
  const headerJson = text.slice(nl + 1, nl + 1 + headerLen);
  const header = JSON.parse(headerJson);
  if (header.v !== FORMAT_VERSION || header.alg !== ALG) {
    throw new Error("Unsupported backup format");
  }
  const iv = Buffer.from(header.iv, "base64");
  const tag = Buffer.from(header.tag, "base64");
  const encStart = nl + 1 + headerLen;
  const enc = blob.subarray(encStart);
  const decipher = crypto.createDecipheriv(ALG, key, iv);
  decipher.setAuthTag(tag);
  const compressed = Buffer.concat([decipher.update(enc), decipher.final()]);
  const json = gunzipSync(compressed).toString("utf8");
  return JSON.parse(json);
}