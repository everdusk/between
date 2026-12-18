import { randomBytes } from "node:crypto";
import { journalErasureKey } from "./redis";
import { readPrivateJson, sealPrivateRecord } from "./private-storage";

export const WEEK_PDF_TTL_SECONDS = 10 * 60;
export const WEEK_PDF_MAX_BYTES = 1_500_000;

export type WeekPdfStored = {
  filename: string;
  pdf: string;
};

export type WeekPdfRedis = {
  eval: (script: string, keys: string[], args: string[]) => Promise<unknown>;
  get: (key: string) => Promise<WeekPdfStored | string | null>;
};

export function weekPdfKey(id: string): string {
  return `between:week-pdf:${id}`;
}

const pdfIndex = (owner: string) => `between:user:${owner}:week-pdfs`;

/** Revoke all outstanding download links for the journal, including linked copies. */
export async function eraseWeekPdfs(redis: Pick<WeekPdfRedis, "eval">, owner: string) {
  await redis.eval(
    `for _,id in ipairs(redis.call('SMEMBERS',KEYS[1])) do
       redis.call('DEL',ARGV[1]..id)
     end
     return redis.call('DEL',KEYS[1])`,
    [pdfIndex(owner)], [weekPdfKey("")],
  );
}

/** Keep the download name inside the ASCII pattern the sheet already uses. */
export function safePdfName(name: string): string {
  const trimmed = name.trim();
  if (/^between-[A-Za-z0-9._-]+\.pdf$/.test(trimmed)) return trimmed;
  return "between-week.pdf";
}

export async function saveWeekPdfFile(
  redis: Pick<WeekPdfRedis, "eval">,
  owner: string,
  cacheId: string,
  bytes: Uint8Array,
  filename: string,
): Promise<string> {
  if (bytes.byteLength < 5 || bytes.byteLength > WEEK_PDF_MAX_BYTES) {
    throw new Error("size");
  }
  const head = Buffer.from(bytes.subarray(0, 5)).toString("utf8");
  if (head !== "%PDF-") throw new Error("type");
  const id = randomBytes(16).toString("hex");
  const key = weekPdfKey(id);
  // Register and store atomically. Never re-create a download after account erasure.
  const stored = await redis.eval(
    `if redis.call('GET',KEYS[3])~=ARGV[1] or redis.call('EXISTS',KEYS[4])==1 then return 0 end
     redis.call('SADD',KEYS[2],ARGV[2])
     redis.call('EXPIRE',KEYS[2],ARGV[4])
     redis.call('SET',KEYS[1],ARGV[3],'EX',ARGV[4])
     return 1`,
    [key, pdfIndex(owner), `between:user:${owner}:cache-id`, journalErasureKey(owner)],
    [cacheId, id, sealPrivateRecord(key, JSON.stringify({
      filename: safePdfName(filename), pdf: Buffer.from(bytes).toString("base64"),
    })), String(WEEK_PDF_TTL_SECONDS)],
  );
  if (stored !== 1) throw new Error("journal changed");
  return id;
}

export async function loadWeekPdfFile(
  redis: Pick<WeekPdfRedis, "get">,
  id: string,
): Promise<{ filename: string; bytes: Uint8Array } | null> {
  if (!/^[a-f0-9]{32}$/.test(id)) return null;
  const key = weekPdfKey(id);
  const raw = await redis.get(key);
  let stored: WeekPdfStored | null = null;
  try {
    stored = readPrivateJson<WeekPdfStored>(key, raw);
  } catch {
    return null;
  }
  if (!stored || typeof stored.pdf !== "string" || typeof stored.filename !== "string") return null;
  const bytes = Buffer.from(stored.pdf, "base64");
  if (bytes.subarray(0, 5).toString("utf8") !== "%PDF-") return null;
  return { filename: safePdfName(stored.filename), bytes };
}
