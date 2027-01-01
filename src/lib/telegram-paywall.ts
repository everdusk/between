import { rememberOffer } from "./return-activity";
import { countBotOffer } from "./analytics";
import { createStarsInvoice } from "./stars-invoice";
import { appUrl } from "./telegram-auth";
import { telegramCall, telegramRequest } from "./telegram-bot";
import { formattedPrice, telegramPrices } from "./telegram-prices";

const methods = [[
  { text: "⭐ Telegram Stars", callback_data: "premium:stars" },
  { text: "₽ Карта или СБП", callback_data: "premium:sbp" },
]];
const back = [{ text: "‹ Способ оплаты", callback_data: "premium:back" }];

export async function sendTelegramPaywall(chatId: number, exhausted = false, username?: string | null) {
  await deliverTelegramPaywall(chatId, exhausted);
  await rememberOffer("telegram", chatId);
  await countBotOffer("telegram", chatId, username, !exhausted);
}

async function deliverTelegramPaywall(chatId: number, exhausted: boolean) {
  const prices = telegramPrices();
  const image = new URL("/api/telegram/paywall", appUrl());
  image.searchParams.set("v", `4-${prices.map(p => `${p.rub}-${p.stars}`).join("-")}`);
  const caption = [
    exhausted ? "Бесплатные ответы закончились." : "Премиум Between",
    "С подпиской продолжим с того места, где остановились. Я буду собирать важное из наших разговоров в дневник, замечать, как меняется твоё настроение, и напоминать, что тебе уже помогало.",
    "В рублях автопродление подключается по желанию. В Stars месяц продлевается каждые 30 дней до отмены в Telegram, неделя и год оплачиваются разово.",
    "Как тебе удобнее оплатить?",
  ].join("\n\n");
  const common = { chat_id: chatId, reply_markup: { inline_keyboard: methods } };
  const sent = await telegramCall("sendPhoto", { ...common, photo: image.href, caption }, AbortSignal.timeout(8000));
  if (sent.ok) return;
  const list = prices.map(p => `${p.title} · ${formattedPrice(p.stars)} ⭐ или ${formattedPrice(p.rub)} ₽`).join("\n");
  if (!await telegramRequest("sendMessage", { ...common, text: list + "\n\n" + caption })) {
    throw new Error("Telegram paywall delivery failed");
  }
}

async function planRows(method: "stars" | "sbp") {
  return Promise.all(telegramPrices().map(async ({ plan, title, rub, stars }) => {
    if (method === "sbp") {
      const url = new URL("/subscribe", appUrl());
      url.search = new URLSearchParams({ method, plan }).toString();
      return [{ text: `${title} · ${formattedPrice(rub)} ₽`, web_app: { url: url.href } }];
    }
    const { created, amount } = await createStarsInvoice(plan, "ru");
    if (!created.ok || !created.result || stars !== amount) throw new Error("Stars invoice unavailable");
    return [{ text: `${title} · ${formattedPrice(stars)} ⭐${plan === "month" ? " · автопродление" : ""}`, url: created.result }];
  }));
}

export async function handlePaywallButton(callback: {
  id: string;
  from: { id: number; username?: string };
  data: string;
  message?: { message_id: number; chat: { id: number; type?: string } };
}) {
  await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
  const { message, data } = callback;
  if (message?.chat.type !== "private" || message.chat.id !== callback.from.id) return;
  const chat_id = message.chat.id;
  if (data === "premium:open") return sendTelegramPaywall(chat_id, false, callback.from.username);
  if (data !== "premium:stars" && data !== "premium:sbp" && data !== "premium:back") return;
  const rows = data === "premium:back" ? methods :
    await planRows(data === "premium:stars" ? "stars" : "sbp").then(plans => [...plans, back]).catch(() => null);
  if (rows) {
    const edited = await telegramCall("editMessageReplyMarkup", {
      chat_id, message_id: message.message_id, reply_markup: { inline_keyboard: rows },
    });
    if (edited.ok || edited.description.includes("message is not modified")) return;
  }
  await telegramRequest("sendMessage", {
    chat_id, text: "Не получилось открыть тарифы. Попробуй ещё раз или выбери другой способ оплаты.",
    reply_markup: { inline_keyboard: methods },
  });
}
