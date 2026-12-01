import { emptyStore } from "./types";
import { getRedis, journalCacheId, readUserStoreSnapshot, storeKey } from "./redis";
import { sealPrivateRecord } from "./private-storage";
import { translate } from "./messages";
import type { LocaleId } from "./i18n";

export function notificationChoice(value: string): "evening" | "off" | null {
  return value === "nf:evening" ? "evening" : value === "nf:off" ? "off" : null;
}

/** Patch only notification settings, preserving notes written concurrently. */
export async function setNotificationChoice(owner: string, payload: string, locale: LocaleId): Promise<string | null> {
  const choice = notificationChoice(payload);
  const redis = getRedis();
  if (!choice || !redis) return null;
  const patch = choice === "off"
    ? { moodPolls: false, eveningNudge: false, serviceReminders: false }
    : { moodPolls: true, moodFrequency: "evening", eveningNudge: false };
  const key = storeKey(owner);
  const cacheId = await journalCacheId(owner);
  const updatedAt = new Date().toISOString();
  for (let attempt = 0; attempt < 4; attempt++) {
    const { stamp, original } = await readUserStoreSnapshot(redis, key);
    const store = original ?? emptyStore();
    const updated = { ...store, notify: { ...store.notify, ...patch, updatedAt } };
    const saved = await redis.eval<string[], number>(`
if redis.call('GET', KEYS[2]) ~= ARGV[3] then return -1 end
if redis.sha1hex(redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
return 1`, [key, `between:user:${owner}:cache-id`], [stamp, sealPrivateRecord(key, JSON.stringify(updated)), cacheId]);
    if (saved < 0) return null;
    if (saved) return translate(locale, choice === "off" ? "botQuietOffSaved" : "botQuietEveningSaved");
  }
  throw new Error("Notification preferences changed concurrently");
}

export function notificationChoiceRows(locale: LocaleId) {
  return [[{ text: translate(locale, "pollEveningOnly"), data: "nf:evening" }],
    [{ text: translate(locale, "botQuietOff"), data: "nf:off" }]];
}
