import { createCipheriv, randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [expires, hash] = process.env.COMPANION_DIARY_MOOD_STATUS?.split(":") ?? [];
if (process.env.VERCEL_ENV !== "production" || !expires || Number(expires) <= Date.now() ||
    !hash || !/^[0-9a-f]{64}$/u.test(hash)) process.exit(0);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server") specifier = "next/server.js";
    if (specifier.startsWith("@/")) specifier = new URL(specifier.slice(2), pathToFileURL(join(process.cwd(), "src") + "/")).href;
    try { return next(specifier, context); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ERR_UNSUPPORTED_DIR_IMPORT") return next(specifier + "/index.ts", context);
      if (code === "ERR_MODULE_NOT_FOUND" && /^(?:\.|file:)/u.test(specifier) &&
          !/\.[cm]?[jt]sx?$/u.test(specifier)) return next(specifier + ".ts", context);
      throw error;
    }
  },
});
const { getRedis, getUserTimezone, loadUserStore } = await import("../src/lib/redis");
const { resolveJournalId } = await import("../src/lib/web-account-store");
const { companionMoodHistory, moodCheckinHours, moodTimingAudit } = await import("../src/lib/mood-history");
const { resolveTimeZone, todayInTimeZone } = await import("../src/lib/zoned");
try {
  const redis = getRedis();
  const user = Number(await redis?.get("between:pilot:weekly-review:telegram-id"));
  if (!Number.isSafeInteger(user) || user <= 0) throw new Error("owner_not_pinned");
  const owner = await resolveJournalId(user);
  const [store, zone] = await Promise.all([loadUserStore(owner), getUserTimezone(owner)]);
  const timeZone = resolveTimeZone(zone);
  const today = todayInTimeZone(timeZone);
  const result = {
    timeZone,
    daysWithMarks: companionMoodHistory(store, today, timeZone)?.daysWithMarks ?? 0,
    hours: moodCheckinHours(store, today, timeZone) ?? null,
    timing: moodTimingAudit(store, today, timeZone),
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(hash, "hex"), iv);
  const encrypted = Buffer.concat([iv, cipher.update(JSON.stringify(result), "utf8"), cipher.final(), cipher.getAuthTag()]);
  console.log("MOOD_TIMING_AUDIT_SEALED " + encrypted.toString("base64url"));
} catch {
  console.error("MOOD_TIMING_AUDIT_UNAVAILABLE");
  process.exitCode = 1;
}
