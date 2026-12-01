import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const PREFIX = "between:encrypted:";
const VERSION = "v1";
const KEY_ID = /^[a-zA-Z0-9_-]{1,32}$/u;
type Keyring = { active: string; keys: Map<string, Buffer> };
let cached: { source: string; ring: Keyring } | undefined;

function keyring(): Keyring | undefined {
  const source = process.env.BETWEEN_STORAGE_KEYRING;
  if (!source) {
    if (process.env.VERCEL_ENV === "production" ||
        (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)) {
      throw new Error("Private storage keyring is required");
    }
    return;
  }
  if (cached?.source === source) return cached.ring;

  try {
    const config = JSON.parse(source);
    if (!config || typeof config.active !== "string" || !KEY_ID.test(config.active) ||
        !config.keys || typeof config.keys !== "object" || Array.isArray(config.keys)) throw new Error();
    const keys = new Map<string, Buffer>();
    for (const [id, encoded] of Object.entries(config.keys)) {
      if (!KEY_ID.test(id) || typeof encoded !== "string" || !/^[a-zA-Z0-9_-]{43}$/u.test(encoded)) throw new Error();
      const key = Buffer.from(encoded, "base64url");
      if (key.length !== 32 || key.toString("base64url") !== encoded) throw new Error();
      keys.set(id, key);
    }
    if (!keys.has(config.active)) throw new Error();
    const ring = { active: config.active, keys };
    cached = { source, ring };
    return ring;
  } catch {
    throw new Error("Invalid private storage keyring");
  }
}

export function privateStorageKeyId() {
  return keyring()?.active;
}

export function privateHashFieldKey(key: string, field: string): string {
  return "hash:" + key + "\0" + field;
}

function associatedData(redisKey: string, keyId: string): Buffer {
  return Buffer.from(PREFIX + VERSION + ":" + keyId + ":" + redisKey, "utf8");
}

/** Encrypt the exact Redis value. The Redis key is authenticated with the ciphertext. */
export function sealPrivateRecord(redisKey: string, value: string): string {
  const ring = keyring();
  if (!ring) return value;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ring.keys.get(ring.active)!, nonce, { authTagLength: 16 });
  cipher.setAAD(associatedData(redisKey, ring.active));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return PREFIX + [VERSION, ring.active, nonce.toString("base64url"), ciphertext.toString("base64url"),
    cipher.getAuthTag().toString("base64url")].join(":");
}

/** Read both encrypted records and plaintext records created before encryption was enabled. */
export function openPrivateRecord(redisKey: string, value: unknown): unknown {
  if (typeof value !== "string" || !value.startsWith(PREFIX)) return value;
  const [version, id, nonce, ciphertext, tag, extra] = value.slice(PREFIX.length).split(":");
  if (version !== VERSION || !id || !nonce || ciphertext === undefined || !tag || extra !== undefined) {
    throw new Error("Invalid private storage envelope");
  }
  const key = keyring()?.keys.get(id);
  if (!key) throw new Error("Private storage key unavailable");
  try {
    const nonceBytes = Buffer.from(nonce, "base64url");
    const tagBytes = Buffer.from(tag, "base64url");
    if (nonceBytes.length !== 12 || tagBytes.length !== 16) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, nonceBytes, { authTagLength: 16 });
    decipher.setAAD(associatedData(redisKey, id));
    decipher.setAuthTag(tagBytes);
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Private storage authentication failed");
  }
}

export function readPrivateJson<T>(redisKey: string, value: unknown): T | null {
  if (value == null || value === "") return null;
  const decoded = openPrivateRecord(redisKey, value);
  try {
    return (typeof decoded === "string" ? JSON.parse(decoded) : decoded) as T;
  } catch {
    throw new Error("Invalid private storage JSON");
  }
}

export function readPrivateText(redisKey: string, value: unknown): string | null {
  const text = openPrivateRecord(redisKey, value);
  return typeof text === "string" && text.length ? text : null;
}

/** Return a replacement only for legacy plaintext or an older key. Authenticate every encrypted record. */
export function rekeyPrivateRecord(redisKey: string, value: string): string | undefined {
  const id = privateStorageKeyId();
  if (!id) throw new Error("Private storage keyring is required for migration");
  const plaintext = openPrivateRecord(redisKey, value) as string;
  if (!value.startsWith(PREFIX + VERSION + ":" + id + ":")) return sealPrivateRecord(redisKey, plaintext);
}
