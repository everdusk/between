import type { Redis } from "@upstash/redis";
import { companionReminderTime, nextCompanionReminder, parseCompanionReminder, type CompanionReminderSchedule } from "./companion-reminder";
import { privateHashFieldKey, readPrivateJson, sealPrivateRecord } from "./private-storage";
import { getRedis, getUserTimezone, journalErasureKey as erasingKey } from "./redis";
import { maxToken, sendMaxReminder } from "./max-bot";
import { telegramCall, telegramDeliveryBlocked } from "./telegram-bot";
import { maxStorageId } from "./web-account";
import { resolveJournalId } from "./web-account-store";
import { runDueDiaries } from "./companion-diary-worker";
import { diaryDue } from "./companion-diary-episodes";

type Reminder = { text: string; schedule: CompanionReminderSchedule; due: number; epoch: string; retries?: number };
type Messenger = "telegram" | "max";
const queueKey = (channel: Messenger) => "between:" + channel + "-reminders:due";
const runnerKey = (channel: Messenger) => "between:" + channel + "-reminders:runner";

export async function reminderRunnerActive(channel: Messenger = "telegram") {
  const redis = getRedis();
  return Boolean(redis && await redis.exists(runnerKey(channel)));
}
const collection = (owner: string) => "between:user:" + owner + ":companion:reminders";
const epochKey = (owner: string) => "between:user:" + owner + ":cache-id";
const inFlightKey = (owner: string) => collection(owner) + ":in-flight";
const fieldKey = (chat: number, id: number) => chat + ":" + id;
const queueMember = (owner: string, chat: number, id: number) => owner + "|" + chat + "|" + id;

type ReminderErasureRedis = Pick<Redis, "eval" | "set">;

export async function withErasedCompanionReminders<T>(redis: ReminderErasureRedis, owners: readonly string[], erase: () => Promise<T>) {
  const keys = owners.filter(owner => owner && !/[*?[\]\\|]/u.test(owner)).map(owner => ({
    owner, key: collection(owner), marker: erasingKey(owner),
  }));
  const lease = crypto.randomUUID();
  try {
    for (const { marker } of keys) {
      if (!(await redis.set(marker, lease, { nx: true, ex: 180 }))) throw new Error("reminder erasure already in progress");
    }
    for (const { owner, key } of keys) {
      const activeDeliveries = () => redis.eval<string[], number>(
        "redis.call('ZREMRANGEBYSCORE',KEYS[1],0,ARGV[1]); return redis.call('ZCARD',KEYS[1])",
        [inFlightKey(owner)], [String(Date.now())],
      );
      for (let attempt = 0; await activeDeliveries(); attempt++) {
        if (attempt === 24) throw new Error("reminder delivery still in progress");
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      await redis.eval<string[], number>(
        "for _,field in ipairs(redis.call('HKEYS',KEYS[1])) do " +
        "local chat,id=string.match(field,'^(%d+):(%d+)$'); " +
        "if chat then redis.call('ZREM',KEYS[2],ARGV[1]..'|'..chat..'|'..id) end end " +
        "redis.call('ZREM',KEYS[3],ARGV[2],ARGV[2]..':chat'); return redis.call('DEL',KEYS[1])",
        [key, queueKey(owner.startsWith("max:") ? "max" : "telegram"),diaryDue], [owner,"between:user:"+owner+":companion"],
      );
    }
    return await erase();
  } finally {
    await Promise.all(keys.map(({ marker }) => redis.eval<string[], number>(
      "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", [marker], [lease],
    )));
  }
}

const help = {
  time: "Укажи одно время, например «Напомни завтра в 12:30 позвонить маме».",
  schedule: "Укажи одну дату или простой повтор. Например, «Напомни 7 декабря в 12:00 позвонить» или «Напоминай по будням в 12:00 приседать».",
  text: "Напиши, о чём напомнить, и укажи время. Текст может быть длиной до 500 символов.",
  past: "К этому времени напоминание уже не успеет. Укажи более позднее время.",
  cancel: "Укажи номер, например «Отмени напоминание 42». Номера есть в списке «Мои напоминания».",
};

function timeZoneLabel(zone: string) {
  return zone === "Europe/Moscow" ? "по Москве" : "часовой пояс " + zone;
}

export async function saveCompanionReminder(redis: Redis, input: {
  text: string; owner: string; chat: number; id: number; epoch: string; now?: number; channel?: Messenger;
}): Promise<string | undefined> {
  const { text, chat, id, epoch, now = Date.now(), channel = "telegram" } = input;
  // Only personal reminder requests should call timezone storage or touch this queue.
  const preliminary = parseCompanionReminder(text, now);
  if (!preliminary) return;
  // A journal can be shared or linked later. Bind MAX deliveries to its private chat and chat epoch.
  const owner = channel === "max" ? maxStorageId(chat) : input.owner;
  const queue = queueKey(channel);
  const key = collection(owner);
  if (preliminary.kind === "list") {
    const records = await redis.hgetall<Record<string, string>>(key) ?? {};
    const upcoming = Object.entries(records).flatMap(([field, value]) => {
      if (!field.startsWith(chat + ":")) return [];
      const body = readPrivateJson<Reminder>(privateHashFieldKey(key, field), value);
      return body?.epoch === epoch ? [{ id: field.slice(String(chat).length + 1), ...body }] : [];
    }).sort((a, b) => a.due - b.due);
    if (!upcoming.length) return "Активных напоминаний пока нет.";
    return upcoming.slice(0, 15).map(item =>
      "№" + item.id + " · " + item.text + "\n" + companionReminderTime(item.schedule, item.due) + " (" + timeZoneLabel(item.schedule.timeZone) + ").",
    ).join("\n\n").slice(0, 3900) + "\n\nЧтобы отменить, напиши «Отмени напоминание» и его номер.";
  }
  if (preliminary.kind === "cancel") {
    const target = fieldKey(chat, preliminary.id);
    const removed = await redis.eval<string[], number>(
      "if redis.call('GET',KEYS[3])~=ARGV[3] then return 0 end " +
      "local prior=redis.call('GET',KEYS[4]); if prior then return tonumber(prior) end " +
      "local removed=redis.call('HDEL',KEYS[1],ARGV[1]); redis.call('ZREM',KEYS[2],ARGV[2]); " +
      "if removed==1 and tonumber(redis.call('ZSCORE',KEYS[5],ARGV[1]) or '0')>tonumber(ARGV[4]) then removed=2 end " +
      "redis.call('SET',KEYS[4],removed,'EX',172800); return removed",
      [key, queue, epochKey(owner), key + ":cancel:" + fieldKey(chat, id), inFlightKey(owner)],
      [target, queueMember(owner, chat, preliminary.id), epoch, String(Date.now())],
    );
    if (removed === 2) return "Напоминание №" + preliminary.id + " отменено. Сообщение уже отправляется и ещё может прийти.";
    return removed ? "Напоминание №" + preliminary.id + " отменено." : "Активное напоминание с таким номером не нашлось.";
  }
  // A date that has passed in Moscow may still be in the future in the journal timezone.
  const command = parseCompanionReminder(text, now, await getUserTimezone(input.owner)) ?? preliminary;
  if (command.kind === "help") return help[command.reason];
  if (command.kind !== "create") return;
  const field = fieldKey(chat, id);
  const item: Reminder = { text: command.text, schedule: command.schedule, due: command.due, epoch };
  const saved = await redis.eval<string[], number>(
    "if redis.call('GET',KEYS[3])~=ARGV[5] or redis.call('EXISTS',KEYS[6])==1 then return -1 end " +
    "if redis.call('EXISTS',KEYS[4])==1 or redis.call('HEXISTS',KEYS[1],ARGV[1])==1 then return 0 end " +
    "if redis.call('EXISTS',KEYS[5])==0 then return -2 end " +
    "redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]); redis.call('ZADD',KEYS[2],ARGV[3],ARGV[4]); " +
    "redis.call('SET',KEYS[4],'1','EX',172800); return 1",
    [key, queue, epochKey(owner), key + ":received:" + field, runnerKey(channel), erasingKey(owner)],
    [field, sealPrivateRecord(privateHashFieldKey(key, field), JSON.stringify(item)), String(item.due), queueMember(owner, chat, id), epoch],
  );
  if (!saved) return "Запрос №" + id + " уже обработан. Активные можно посмотреть по фразе «Мои напоминания».";
  if (saved < 0) return "Сейчас напоминание сохранить не получилось. Попробуй чуть позже.";
  return "🔔 " + item.text + "\n" + companionReminderTime(item.schedule, item.due) + " (" + timeZoneLabel(item.schedule.timeZone) + ").\nНапоминание №" + id + ".";
}

type Delivery = "sent" | "blocked" | "retry" | "unknown";
type Outcome = "sent" | "skipped" | "retry" | "uncertain";

async function telegramDelivery(chat: number, text: string): Promise<Delivery> {
  const response = await telegramCall("sendMessage", { chat_id: chat, text: "🔔 " + text }, AbortSignal.timeout(8000));
  if (response.ok) return "sent";
  if (telegramDeliveryBlocked(response.description) || /chat not found/iu.test(response.description)) return "blocked";
  // Telegram may already have accepted a request whose network response we lost.
  return response.description === "network" ? "unknown" : "retry";
}

export async function dispatchCompanionReminders(redis: Redis, input: {
  now?: number; resumedAt?: number; deliver?: (chat: number, text: string) => Promise<Delivery>;
  channel?: Messenger;
  resolveOwner?: (chat: number) => Promise<string>;
} = {}) {
  const { now = Date.now(), channel = "telegram", resolveOwner = resolveJournalId } = input;
  const queue = queueKey(channel);
  const deliver = input.deliver ?? (channel === "max" ? sendMaxReminder : telegramDelivery);
  const counts = { sent: 0, skipped: 0, retry: 0, uncertain: 0, errors: 0 };
  const members = await redis.zrange<string[]>(queue, 0, now, { byScore: true, offset: 0, count: 40 });
  async function send(member: string): Promise<Outcome> {
    const [owner, chatStr, idStr] = member.split("|");
    const chat = Number(chatStr), id = Number(idStr);
    if (!owner || !Number.isSafeInteger(chat) || !Number.isSafeInteger(id) || chat < 1 || id < 1 ||
        (channel === "max" ? owner !== maxStorageId(chat) : owner.startsWith("max:"))) {
      await redis.zrem(queue, member);
      return "skipped";
    }
    const key = collection(owner);
    const field = fieldKey(chat, id);
    const lock = key + ":send:" + field;
    const lease = crypto.randomUUID();
    if (!(await redis.set(lock, lease, { nx: true, ex: 60 }))) return "skipped";
    try {
      const [raw, score, epoch] = await Promise.all([
        redis.hget<string>(key, field), redis.zscore(queue, member), redis.get<string>(epochKey(owner)),
      ]);
      if (score == null || score > now) return "skipped";
      const privacyKey = privateHashFieldKey(key, field);
      const item = readPrivateJson<Reminder>(privacyKey, raw);
      const valid = !!epoch && item?.epoch === epoch && (channel === "max" || await resolveOwner(chat) === owner);
      const expiredDuringPause = !!item && item.due < (input.resumedAt ?? 0);
      const attempted = key + ":attempt:" + field + ":" + item?.due;
      const claim = valid && item && !expiredDuringPause ? await redis.eval<string[], number>(
        "if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('GET',KEYS[2])~=ARGV[2] " +
        "or redis.call('HGET',KEYS[3],ARGV[3])~=ARGV[4] or redis.call('EXISTS',KEYS[5])==1 then return -1 end " +
        "if not redis.call('SET',KEYS[4],'1','NX','EX',172800) then return 0 end " +
        "redis.call('EXPIRE',KEYS[1],60); redis.call('ZADD',KEYS[6],ARGV[5],ARGV[3]); redis.call('EXPIRE',KEYS[6],120); return 1",
        [lock, epochKey(owner), key, attempted, erasingKey(owner), inFlightKey(owner)],
        [lease, epoch ?? "", field, raw ?? "", String(Date.now() + 60_000)],
      ) : -1;
      if (valid && !expiredDuringPause && claim < 0) return "skipped";
      const next = item && item.schedule.cadence !== "once" ? nextCompanionReminder(item.schedule, now) : undefined;
      const delivery = claim === 1 && item ? await deliver(chat, item.text) : claim === 0 ? "unknown" : "blocked";
      const retryAt = delivery === "retry" && (item?.retries ?? 0) < 2 ? now + 120_000 : undefined;
      const due = valid && expiredDuringPause ? next : delivery === "blocked" ? undefined : retryAt ?? next;
      const updated = due === undefined || !item ? "" : sealPrivateRecord(privacyKey, JSON.stringify({
        ...item, due: retryAt ? item.due : due, retries: retryAt ? (item.retries ?? 0) + 1 : 0,
      }));
      await redis.eval<string[], number>(
        "if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end " +
        "local current=redis.call('HGET',KEYS[2],ARGV[2]); if (current or '')~=ARGV[3] then return 0 end " +
        "if ARGV[4]=='' or redis.call('GET',KEYS[4])~=ARGV[7] then " +
        " redis.call('HDEL',KEYS[2],ARGV[2]); redis.call('ZREM',KEYS[3],ARGV[5]); " +
        "else redis.call('HSET',KEYS[2],ARGV[2],ARGV[4]); redis.call('ZADD',KEYS[3],ARGV[6],ARGV[5]); end " +
        "if ARGV[8]=='1' then redis.call('DEL',KEYS[5]) end return 1",
        [lock, key, queue, epochKey(owner), attempted],
        [lease, field, raw ?? "", updated, member, String(due ?? 0), epoch ?? "", retryAt ? "1" : "0"],
      );
      return delivery === "blocked" ? "skipped" : delivery === "unknown" ? "uncertain" : delivery;
    } finally {
      await redis.eval<string[], number>(
        "if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end " +
        "redis.call('ZREM',KEYS[2],ARGV[2]); return redis.call('DEL',KEYS[1])",
        [lock, inFlightKey(owner)], [lease, field],
      );
    }
  }

  for (let offset = 0; offset < members.length; offset += 8) {
    const batch = await Promise.allSettled(members.slice(offset, offset + 8).map(send));
    for (const result of batch) {
      if (result.status === "fulfilled") counts[result.value]++;
      else counts.errors++;
    }
  }
  return counts;
}

async function runChannel(redis: Redis, channel: Messenger) {
  const heartbeat = runnerKey(channel);
  // Persist the restart once so overdue requests from the pause never arrive in a burst.
  const resumedAt = await redis.eval<string[], number>(
    "redis.call('SET',KEYS[1],ARGV[1],'NX'); return tonumber(redis.call('GET',KEYS[1]))",
    [heartbeat + ":resumed-202612"], [String(Date.now())],
  );
  const counts = await dispatchCompanionReminders(redis, { channel, resumedAt });
  await redis.set(heartbeat, "1", { ex: 360 });
  return counts;
}

export async function runCompanionReminderSchedule() {
  const redis = getRedis();
  if (!redis) return null;
  const telegram = process.env.BOT_TOKEN?.trim();
  const max = maxToken();
  if (!telegram && !max) return null;
  const [tg, mx] = await Promise.allSettled([
    telegram ? runChannel(redis, "telegram") : null,
    max ? runChannel(redis, "max") : null,
    runDueDiaries(redis).catch(() => console.warn("diary_runner_failed")),
  ]);
  if (tg.status === "rejected") console.error("telegram_reminder_runner_failed");
  if (mx.status === "rejected") console.error("max_reminder_runner_failed");
  if (!(tg.status === "fulfilled" && tg.value) && !(mx.status === "fulfilled" && mx.value)) return null;
  return {
    ...(tg.status === "fulfilled" ? tg.value : { errors: 1 }),
    max: mx.status === "fulfilled" ? mx.value : { errors: 1 },
  };
}
