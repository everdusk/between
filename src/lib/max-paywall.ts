import { rememberOffer } from "./return-activity";
import { countBotOffer } from "./analytics";
import { sendMaxOffer, type MaxKeyboard } from "./max-bot";
import { appUrl } from "./telegram-auth";
import { formattedPrice, telegramPrices } from "./telegram-prices";

export async function sendMaxPaywall(userId: number, heading?: string, username?: string | null) {
  const name = process.env.MAX_BOT_USERNAME?.trim().replace(/^@/, "") ?? "";
  if (!/^[A-Za-z0-9_]{3,64}$/.test(name)) throw new Error("Missing MAX mini app username");
  const prices = telegramPrices();
  const image = new URL("/api/max/paywall", appUrl());
  image.searchParams.set("v", "2-" + prices.map(item => item.rub).join("-"));
  const text = [
    heading ?? "Премиум Between",
    "С подпиской продолжим с того места, где остановились. Я буду собирать важное из наших разговоров в дневник, замечать, как меняется твоё настроение, и напоминать, что тебе уже помогало.",
    "Выбери срок и оплати картой или через СБП. Автопродление можно подключить при оплате и отключить в «Аккаунте».",
  ].join("\n\n");
  const keyboard: MaxKeyboard = {
    type: "inline_keyboard",
    payload: {
      buttons: prices.map(({ plan, title, rub }) => [{
        type: "open_app", web_app: name, payload: "subscribe_" + plan,
        text: title + " · " + formattedPrice(rub) + " ₽",
      }]),
    },
  };
  if (!await sendMaxOffer(userId, text, image.href, keyboard)) throw new Error("MAX paywall delivery failed");
  await rememberOffer("max", userId);
  await countBotOffer("max", userId, username, heading === undefined);
}
