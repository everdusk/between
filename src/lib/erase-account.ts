import type { Actor } from "./account-actor";
import { maxStorageId, webStorageId } from "./web-account";
import { eraseWeekPdfs } from "./week-pdf-file";
import { eraseCompanionCredits } from "./companion-credits";
import { getRedis } from "./redis";
import { readPrivateJson } from "./private-storage";
import type { Billing } from "./subscription";
import { landingKey } from "./landing-funnel";
import { withErasedCompanionReminders } from "./companion-reminder-server";
import { diaryGeminiSearchKey, diarySearchKey } from "./diary-search-keys";
import { accountIdForMax, accountIdForTelegram, loadAccount, type AccountRecord } from "./web-account-store";

const USERS_KEY = "between:users";

export type ErasureAccount = {
  id: string;
  email: string;
  telegramUserId: number | null;
  maxUserId: number | null;
  providers: Partial<Record<"vk" | "yandex" | "sber", string>>;
  resetTokenHash: string | null;
};

type EraseRedis = Parameters<typeof withErasedCompanionReminders>[0] & {
  del: (...keys: string[]) => Promise<unknown>;
  get: (key: string) => Promise<unknown>;
  srem: (key: string, ...members: string[]) => Promise<unknown>;
  zrem?: (key: string, ...members: string[]) => Promise<unknown>;
  scan: (
    cursor: string | number,
    opts: { match: string; count: number },
  ) => Promise<[string | number, string[]]>;
};

/** Fixed keys and scan patterns for one journal. Does not include another person's id. */
export function erasurePlan(input: {
  storageIds: string[];
  account: ErasureAccount | null;
}): { keys: string[]; patterns: string[] } {
  const keys: string[] = [];
  const patterns: string[] = [];
  for (const id of input.storageIds) {
    if (!id || /[*?[\]\\]/.test(id)) continue;
    const pepper = process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim();
    const channel = /^(max:)?([1-9]\d*)$/.exec(id);
    if (pepper && channel) keys.push(landingKey(channel[1] ? "max" : "telegram", channel[2], pepper));
    keys.push(
      `between:user:${id}:store`,
      `between:user:${id}:tz`,
      `between:user:${id}:week-access`,
      `between:user:${id}:billing`,
      `between:user:${id}:billing:lock`,
      `between:user:${id}:locale`,
      `between:user:${id}:device-locale`,
      `between:user:${id}:bot-intro`,
      `between:user:${id}:source`,
      `between:user:${id}:name`,
      `between:user:${id}:cache-id`,
      `between:user:${id}:companion`,
      diarySearchKey(id),
      diaryGeminiSearchKey(id),
      `between:onboard:${id}`,
    );
    patterns.push(
      `between:user:${id}:brief:*`,
      `between:user:${id}:companion:*`,
      `between:user:${id}:brief-latest:*`,
      `between:user:${id}:brief-count:*`,
      `between:digest:${id}:*`,
    );
  }
  const account = input.account;
  if (account) {
    keys.push(
      `between:acct:${account.id}`,
      `between:acct:email:${account.email}`,
      `between:otp:${account.email}`,
      `between:login:fail:${account.email}`,
      `between:signup:${account.email}`,
      `between:reset-wait:${account.email}`,
      `between:reset-active:${account.email}`,
    );
    if (account.resetTokenHash) keys.push(`between:reset:${account.resetTokenHash}`);
    if (account.telegramUserId != null) keys.push(`between:acct:tg:${account.telegramUserId}`);
    if (account.maxUserId != null) keys.push(`between:acct:max:${account.maxUserId}`);
    for (const provider of ["vk", "yandex", "sber"] as const) {
      const subject = account.providers[provider];
      if (subject) keys.push(`between:acct:oauth:${provider}:${subject}`);
    }
  }
  return { keys, patterns };
}

async function deletePattern(redis: EraseRedis, pattern: string): Promise<void> {
  let cursor: string | number = 0;
  do {
    const [next, found] = await redis.scan(cursor, { match: pattern, count: 200 });
    cursor = next;
    if (found.length) await redis.del(...found);
  } while (String(cursor) !== "0");
}

export async function clearGeneratedBriefCache(redis: EraseRedis, owner: string) {
  if (!owner || /[*?[\]\\]/.test(owner)) throw new Error("invalid journal owner");
  await deletePattern(redis, `between:user:${owner}:brief:*`);
  await redis.del(`between:user:${owner}:brief-latest:brief`, `between:user:${owner}:brief-latest:pattern`);
}

function asAccountView(account: AccountRecord, resetTokenHash: string | null): ErasureAccount {
  return {
    id: account.id,
    email: account.email,
    telegramUserId: account.telegramUserId,
    maxUserId: account.maxUserId,
    providers: account.providers,
    resetTokenHash,
  };
}

/** Erase the account, linked journals, chat history and bot memory. Anonymous day counters stay. */
export async function eraseActorData(actor: Actor, redis: EraseRedis | null = getRedis()): Promise<boolean> {
  if (!redis) return false;
  let account: AccountRecord | null = null;
  if (actor.id.startsWith("web:")) {
    account = await loadAccount(actor.id.slice(4));
  } else if (actor.telegramUserId != null) {
    const linked = await accountIdForTelegram(actor.telegramUserId);
    if (linked) account = await loadAccount(linked);
  } else if (actor.messenger === "max" && typeof actor.analyticsId === "number") {
    const linked = await accountIdForMax(actor.analyticsId);
    if (linked) account = await loadAccount(linked);
  }

  const storageIds = new Set<string>([actor.id]);
  if (actor.telegramUserId != null) storageIds.add(String(actor.telegramUserId));
  if (account) {
    storageIds.add(webStorageId(account.id));
    if (account.telegramUserId != null) storageIds.add(String(account.telegramUserId));
    if (account.maxUserId != null) storageIds.add(maxStorageId(account.maxUserId));
  }

  const resetTokenHash = account
    ? await redis.get(`between:reset-active:${account.email}`).then((value) =>
        typeof value === "string" && value ? value : null,
      )
    : null;
  return eraseStoredData(redis, [...storageIds], account ? asAccountView(account, resetTokenHash) : null);
}

// Only pass storage ids resolved from authenticated credentials and server-side links.
export async function eraseStoredData(redis: EraseRedis, storageIds: string[], account: ErasureAccount | null) {
  if (!storageIds.length || storageIds.some(id => !id || /[*?[\]\\|]/u.test(id))) throw new Error("invalid journal owner");
  const plan = erasurePlan({ storageIds, account });
  return withErasedCompanionReminders(redis, storageIds, async () => {
    // Revoke old write credentials before scanning. The erasure lease prevents renewal.
    await redis.del(...storageIds.flatMap(id => [
      `between:user:${id}:cache-id`, `between:user:${id}:companion:lock`, `between:user:${id}:billing:lock`,
    ]));
    for (const id of storageIds) {
      if (id.startsWith("web:")) {
        const key = `between:user:${id}:billing`;
        const raw = await redis.get(key);
        const order = readPrivateJson<Billing>(key, raw)?.order;
        await redis.del(key, ...(order ? ["between:billing:order:" + order.key] : []));
        await redis.zrem?.("between:billing:due", id);
      }
      await eraseWeekPdfs(redis, id);
      if (/^[1-9]\d*$/.test(id)) await eraseCompanionCredits(redis, Number(id));
    }
    for (const pattern of plan.patterns) await deletePattern(redis, pattern);
    for (const set of [USERS_KEY, "between:bots:blocked", "between:stats:quiet"]) {
      await redis.srem(set, ...storageIds);
    }
    if (plan.keys.length) await redis.del(...plan.keys);
    return true;
  });
}
