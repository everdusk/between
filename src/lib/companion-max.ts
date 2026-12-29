import { createHash } from "node:crypto";
import { handleCompanion, maxCompanionKey } from "./companion-server";
import { forgetCommand } from "./companion-forget";
import { handleForget } from "./companion-forget-server";
import { sendMaxPaywall } from "./max-paywall";
import { creditBalance, fifthCreditNotice } from "./companion-credits";
import { companionPaid } from "./companion-credit-message";
import { getRedis } from "./redis";
import { resolveMaxJournalId } from "./web-account-store";
import {
  maxOnboardKeyboard, maxOpenKeyboard, maxUsername, sendMaxMessage, sendMaxMessageDetail, startMaxTyping, type MaxUpdate,
} from "./max-bot";

const midId = (mid: string) => createHash("sha256").update(mid).digest().readUIntBE(0, 6);

// MAX mid is opaque. Keep the receipt stable on redelivery, independently
// of the ordered numeric exchange id used by safety, notes and card progress.
export async function maxExchange(update: MaxUpdate, userId: number) {
  const redis = getRedis();
  if (!redis) throw new Error("Missing MAX storage");
  const callback = update.update_type === "message_callback";
  const timestamp = Number((!callback && update.message?.timestamp) || update.timestamp);
  const source = callback ? update.callback?.callback_id : update.message?.body?.mid;
  if (!source && !(timestamp > 0)) throw new Error("Missing MAX event id");
  const receiptId = createHash("sha256").update(update.update_type + ":" + (source || timestamp)).digest("hex");
  const sequence = maxCompanionKey(userId) + ":sequence";
  const messageId = await redis.eval<string[], number>(
    "local saved=redis.call('GET',KEYS[2]); if saved then return tonumber(saved) end " +
    "redis.call('SET',KEYS[1],ARGV[1],'NX'); local id=redis.call('INCR',KEYS[1]); " +
    "redis.call('SET',KEYS[2],id,'EX',172800); return id",
    [sequence, sequence + ":" + receiptId], [String(Date.now())]);
  return { receiptId, messageId };
}

export async function maxCreditNotice(userId: number, kind: "balance" | "fifth" | "empty", username?: string) {
  const redis = getRedis();
  if (!redis) throw new Error("MAX credits unavailable");
  if (kind === "fifth") {
    const text = await fifthCreditNotice(redis, `max:${userId}`);
    if (text && !await sendMaxMessage(userId, text)) throw new Error("MAX notice delivery failed");
    return;
  }
  const remaining = await creditBalance(redis, `max:${userId}`);
  const paid = kind === "balance" && await companionPaid(await resolveMaxJournalId(userId), userId, username, "max");
  if (kind === "empty" || (!paid && kind === "balance" && remaining <= 0)) {
    return sendMaxPaywall(userId, "Бесплатные ответы закончились.", username);
  }
  const balance = remaining ? "Бесплатных ответов осталось: " + remaining + "." : "Бесплатные ответы закончились.";
  const info = paid ? " У тебя активен премиум." : " С премиумом можно продолжать разговор без расхода бесплатных ответов.";
  if (!await sendMaxMessage(userId, balance + info,
    paid ? undefined : maxOpenKeyboard())) throw new Error("MAX notice delivery failed");
}

export async function handleMaxCompanion(update: MaxUpdate, userId: number, text: string, start = false) {
  if (!getRedis()) return false;
  const { receiptId, messageId } = await maxExchange(update, userId);
  const username = maxUsername(update);
  const callback = update.callback;
  const link = !callback && update.message?.link?.type === "reply" ? update.message.link : undefined;
  const mid = !callback && update.message?.body?.mid;
  const replyTo = !start && link ? {
    author: link.sender?.is_bot ? "assistant" as const : "user" as const,
    messageId: link.message?.mid ? midId(link.message.mid) : 0,
    text: link.message?.text ?? undefined,
  } : undefined;
  if (!start && !callback && forgetCommand(text)) {
    await handleForget(userId, messageId, replyTo, async answer => {
      if (!await sendMaxMessage(userId, answer)) throw new Error("MAX forget reply delivery failed");
    });
    return true;
  }
  return handleCompanion({
    userId, username, messageId, text, start, openIfMissing: !callback && !start && !!text,
    replyTo,
    action: callback?.callback_id && callback.payload ? { id: callback.callback_id, data: callback.payload } : undefined,
    max: { receiptId, mid: mid ? midId(mid) : undefined, notice: kind => maxCreditNotice(userId, kind, username),
      startTyping: () => startMaxTyping(update) },
    say: async (answer, rows) => {
      const delivery = await sendMaxMessageDetail(userId,
        start ? answer + "\n\nЧтобы добавить запись без ответа ИИ, напиши /note и текст записи." : answer,
        rows ? maxOnboardKeyboard(rows) : undefined);
      return delivery.ok && (delivery.mid ? midId(delivery.mid) : true);
    },
  });
}
