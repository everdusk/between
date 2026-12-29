import type { Redis } from "@upstash/redis";
import { creditBalance, fifthCreditNotice, freeAnswers, inviteLink, referralRewardsEnabled } from "./companion-credits";
import { sendTelegramPaywall } from "./telegram-paywall";
import { beginWeekGrant, loadWeekAccess } from "./redis";
import { telegramRequest } from "./telegram-bot";
import { accessForUser, maxAccessIdentity, DEFAULT_RUB_PRICE, DEFAULT_STAR_PRICE } from "./week-access";

export async function companionPaid(owner: string, id: number, username?: string, messenger: "telegram" | "max" = "telegram") {
  const identity = messenger === "max" ? maxAccessIdentity(id, username) : { id, username };
  const now = new Date();
  const resolve = async () => accessForUser(await loadWeekAccess(owner), identity, process.env.WEEK_EXEMPT_USER_IDS, now);
  let access = await resolve();
  if (access.changed && access.record.grantFrom) {
    await beginWeekGrant(owner, access.record.grantFrom);
    access = await resolve();
  }
  return access.view.status === "paid" && !access.view.paused;
}

export async function sendCreditInfo(redis: Redis, id: number, kind: "balance" | "invite" | "fifth" | "empty", paid = false, username?: string | null) {
  if (kind === "fifth") {
    const text = await fifthCreditNotice(redis, id);
    if (text && !await telegramRequest("sendMessage", { chat_id: id, text })) throw new Error("companion credit notice delivery failed");
    return;
  }
  const remaining = await creditBalance(redis, id);
  if (kind === "empty" && remaining <= 0 && !paid) return sendTelegramPaywall(id, true, username);
  const rewards = referralRewardsEnabled();
  const link = await inviteLink(redis, id);
  const price = DEFAULT_STAR_PRICE;
  const rub = DEFAULT_RUB_PRICE;
  const balance = "Бесплатных ответов осталось: " + remaining + ".";
  const premium = "С премиумом можно продолжать разговор без расхода бесплатных ответов. Месяц — " + price + " ⭐ или " + rub + " ₽.";
  const invite = "Когда друг впервые запустит Between по этой ссылке, вы оба получите по " + freeAnswers + " дополнительных ответов.";
  let text: string;
  switch (kind) {
    case "invite":
      text = (rewards ? invite : "Бонусы за приглашения пока на паузе. Вот ссылка на Between, если хочешь поделиться с другом.") + "\n\n" + link;
      break;
    case "balance":
      text = balance + (paid ? " У тебя активен премиум." : "") + (rewards ? "\n\n" + invite : "");
      break;
    case "empty":
      text = (remaining ? balance : "Бесплатные ответы закончились.") + " " + premium + (rewards ? "\n\n" + invite : "") + " Проверить остаток можно командой /balance.";
      break;
  }
  const share = "https://t.me/share/url?" + new URLSearchParams({ url: link, text: rewards ? "Это Between — ИИ-компаньон и дневник. Если впервые откроешь бота по этой ссылке, каждому из нас добавится по 10 ответов 🤍" : "Это Between — ИИ-компаньон и дневник." });
  const rows = rewards || kind === "invite" ? [[{ text: "Пригласить друга", url: share }]] : [];
  const keyboard = { inline_keyboard: kind === "invite" || paid ? rows : [[{ text: "Посмотреть премиум", callback_data: "premium:open" }], ...rows] };
  if (!await telegramRequest("sendMessage", { chat_id: id, text, ...(keyboard.inline_keyboard.length > 0 && { reply_markup: keyboard }) })) throw new Error("companion credit notice delivery failed");
}
