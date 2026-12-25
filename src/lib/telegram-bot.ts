import { appUrl } from "./telegram-auth";
import { betweenStickerIds, type BetweenSticker } from "./companion-stickers";
import type { LocaleId } from "./i18n";
import { sessionTabUrl, subscribeTabUrl, weekTabUrl } from "./launch-section";
import { translate } from "./messages";
import { moodButtonLabel } from "./mood-checkin";
import { PICKER_FEELINGS, type CheckinSlot } from "./types";

const SLOT_CODE: Record<CheckinSlot, string> = {
  morning: "m",
  day: "d",
  evening: "e",
};

const CODE_SLOT: Record<string, CheckinSlot> = {
  m: "morning",
  d: "day",
  e: "evening",
};

export function feelingKeyboard(slot: CheckinSlot, locale: LocaleId = "ru") {
  const code = SLOT_CODE[slot];
  const rows = [];
  for (let index = 0; index < PICKER_FEELINGS.length; index += 3) {
    rows.push(
      PICKER_FEELINGS.slice(index, index + 3).map((feeling, offset) => ({
        text: moodButtonLabel(locale, feeling),
        callback_data: `c:${code}:${index + offset}`,
      })),
    );
  }
  return { inline_keyboard: rows };
}

export function parseFeelingCallback(
  data: string,
): { slot: CheckinSlot; feeling: (typeof PICKER_FEELINGS)[number] } | null {
  const match = /^c:([mde]):(\d)$/.exec(data);
  if (!match) return null;
  const slot = CODE_SLOT[match[1]];
  const feeling = PICKER_FEELINGS[Number(match[2])];
  if (!slot || !feeling) return null;
  return { slot, feeling };
}

export function miniAppKeyboard(url: string, locale: LocaleId = "ru") {
  return {
    inline_keyboard: [[{ text: translate(locale, "botOpen"), web_app: { url } }]],
  };
}

/** Opens the journal on the week, after the first note. */
export function weekOpenKeyboard(url: string, locale: LocaleId = "ru") {
  return {
    inline_keyboard: [[
      { text: translate(locale, "botWeekOpen"), web_app: { url: weekTabUrl(url) } },
    ]],
  };
}

export function sessionOpenKeyboard(url: string, locale: LocaleId = "ru") {
  return { inline_keyboard: [[{
    text: translate(locale, "botSessionSetup"), web_app: { url: sessionTabUrl(url) },
  }]] };
}

export function subscribeKeyboard(url: string, locale: LocaleId = "ru", later = false) {
  const pay = { text: translate(locale, "botPayNow"), web_app: { url: subscribeTabUrl(url) } };
  const row = later
    ? [pay, { text: translate(locale, "botPayLater"), callback_data: "pay:later" }]
    : [pay];
  return { inline_keyboard: [row] };
}

export function onboardReplyMarkup(rows: { text: string; data: string }[][]) {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((button) => button.data === "app:journal"
        ? { text: button.text, web_app: { url: appUrl() } }
        : { text: button.text, callback_data: button.data }),
    ),
  };
}

/** `/paysupport`, `/paysupport@Bot`, and `/paysupport something`. */
export function isBotCommand(text: string, name: string): boolean {
  const lower = text.trim().toLowerCase();
  const command = `/${name.toLowerCase()}`;
  return lower === command || lower.startsWith(`${command} `) || lower.startsWith(`${command}@`);
}

const COMMANDS_EN = [
  { command: "start", description: "Open Between" },
  { command: "journal", description: "Open your journal" },
  { command: "balance", description: "Free replies remaining" },
  { command: "invite", description: "Invite a friend" },
  { command: "sessions", description: "Manage your therapy schedule" },
  { command: "premium", description: "Buy or manage Premium" },
  { command: "paysupport", description: "Stars payment help" },
];

const COMMANDS_RU = [
  { command: "start", description: "Открыть Between" },
  { command: "journal", description: "Открыть дневник" },
  { command: "balance", description: "Сколько бесплатных ответов осталось" },
  { command: "invite", description: "Пригласить друга" },
  { command: "sessions", description: "Расписание встреч с психологом" },
  { command: "premium", description: "Купить Премиум или управлять подпиской" },
  { command: "paysupport", description: "Помощь с оплатой в Telegram Stars" },
];

let commandsReady = false;
let blocksReady = false;

/** Person who blocked the bot in a private chat. A group kick is not this. */
export function blockedTelegramUser(update: {
  chat?: { id?: number; type?: string };
  from?: { id?: number; username?: string };
  old_chat_member?: { status?: string };
  new_chat_member?: { status?: string };
}): { id: number; username?: string } | null {
  if (update.chat?.type !== "private") return null;
  if (update.new_chat_member?.status !== "kicked") return null;
  if (update.old_chat_member?.status === "kicked") return null;
  const userId = update.from?.id ?? update.chat.id;
  if (typeof userId !== "number" || userId <= 0) return null;
  const username = update.from?.username?.trim().replace(/^@/, "");
  return username ? { id: userId, username } : { id: userId };
}

/** Person who unblocked the bot in a private chat. */
export function returnedTelegramUser(update: {
  chat?: { id?: number; type?: string };
  from?: { id?: number };
  old_chat_member?: { status?: string };
  new_chat_member?: { status?: string };
}): { id: number } | null {
  if (update.chat?.type !== "private") return null;
  if (update.old_chat_member?.status !== "kicked") return null;
  const next = update.new_chat_member?.status;
  if (!next || next === "kicked" || next === "left") return null;
  const userId = update.from?.id ?? update.chat.id;
  if (typeof userId !== "number" || userId <= 0) return null;
  return { id: userId };
}

/** Telegram names this when sendMessage fails because the person blocked the bot. */
export function telegramDeliveryBlocked(description: string): boolean {
  return /blocked by the user/i.test(description);
}

/**
 * The production webhook lists update types and leaves blocks out.
 * Add `my_chat_member` without dropping the secret already configured.
 */
export async function ensureTelegramBlocks(): Promise<void> {
  if (blocksReady || !process.env.BOT_TOKEN?.trim()) return;
  const info = await telegramCall<{ url?: string; allowed_updates?: string[] }>("getWebhookInfo", {});
  if (!info.ok || !info.result) return;
  const url = info.result.url?.trim() ?? "";
  const allowed = info.result.allowed_updates ?? [];
  if (!url || allowed.length === 0 || allowed.includes("my_chat_member")) {
    blocksReady = true;
    return;
  }
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const set = await telegramCall("setWebhook", {
    url,
    allowed_updates: [...new Set([...allowed, "my_chat_member"])],
    ...(secret ? { secret_token: secret } : {}),
  });
  if (set.ok) blocksReady = true;
}

/** Menu list Telegram checks when a bot takes Stars. Safe to call on every update. */
export async function publishBotCommands(): Promise<void> {
  if (commandsReady || !process.env.BOT_TOKEN?.trim()) return;
  const english = await telegramRequest("setMyCommands", { commands: COMMANDS_EN });
  const russian = await telegramRequest("setMyCommands", {
    commands: COMMANDS_RU,
    language_code: "ru",
  });
  if (english && russian) commandsReady = true;
}

export async function telegramCall<T>(
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ ok: true; result: T } | { ok: false; description: string }> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return { ok: false, description: "no_token" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const data = (await res.json()) as {
      ok?: boolean;
      result?: T;
      description?: string;
    };
    if (!data.ok) return { ok: false, description: data.description || "telegram_error" };
    return { ok: true, result: data.result as T };
  } catch {
    return { ok: false, description: "network" };
  }
}

export const closingStickerDescription = "Стикер «Я рядом» из Between Hugs";

export async function sendCompanionSticker(chatId: number, kind: BetweenSticker): Promise<number | false> {
  const pack = await telegramCall<{ stickers: { file_id: string; file_unique_id: string }[] }>(
    "getStickerSet", { name: "BetweenHugs" }, AbortSignal.timeout(6000),
  );
  if (!pack.ok) return false;
  // file_unique_id identifies the artwork. sendSticker needs this bot's file_id.
  const sticker = pack.result.stickers.find(item => item.file_unique_id === betweenStickerIds[kind]);
  if (!sticker) return false;
  const sent = await telegramCall<{ message_id: number }>("sendSticker", {
    chat_id: chatId, sticker: sticker.file_id, disable_notification: true,
  }, AbortSignal.timeout(10000));
  return sent.ok && sent.result.message_id;
}

export async function sendCompanionMessage(body: Record<string, unknown>): Promise<number | false> {
  const result = await telegramCall<{ message_id: number }>("sendMessage", body);
  return result.ok && result.result.message_id;
}

export async function telegramRequest(
  method: string,
  body: Record<string, unknown>,
): Promise<boolean> {
  const result = await telegramCall<unknown>(method, body);
  return result.ok;
}

/** Telegram clears the indicator after five seconds or when a reply arrives. */
export function startTelegramTyping(chatId: number): () => void {
  const stop = new AbortController();
  const refresh = () => {
    void telegramCall<boolean>(
      "sendChatAction",
      { chat_id: chatId, action: "typing" },
      AbortSignal.any([stop.signal, AbortSignal.timeout(3000)]),
    );
  };
  refresh();
  const timer = setInterval(refresh, 4000);
  return () => {
    clearInterval(timer);
    stop.abort();
  };
}

/** Welcome with the flow picture. The quiz that follows asks about the session. Text follows if the picture cannot go out. */
export async function sendTelegramWelcome(
  chatId: number,
  caption: string,
  replyMarkup?: unknown,
): Promise<boolean> {
  const text = caption.slice(0, 1024);
  return telegramRequest("sendMessage", {
    chat_id: chatId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

/** The week sheet on the session day. The caption is one line, not the summary. */
export async function sendTelegramDocument(
  chatId: number,
  filename: string,
  bytes: Uint8Array,
  caption: string,
  replyMarkup: unknown,
): Promise<boolean> {
  const token = process.env.BOT_TOKEN?.trim();
  if (!token || bytes.byteLength === 0) return false;
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", caption.slice(0, 1024));
  form.set("reply_markup", JSON.stringify(replyMarkup));
  form.set("document", new File([Buffer.from(bytes)], filename, { type: "application/pdf" }));
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: "POST",
      body: form,
    });
    const data = (await res.json()) as { ok?: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

/** Downloads a voice or audio file. The bot token stays in the request URL and is not logged. */
export async function downloadTelegramFile(
  fileId: string,
): Promise<{ ok: true; bytes: Uint8Array; path: string } | { ok: false }> {
  const meta = await telegramCall<{ file_path?: string; file_size?: number }>("getFile", {
    file_id: fileId,
  });
  if (!meta.ok || !meta.result.file_path) return { ok: false };
  const token = process.env.BOT_TOKEN?.trim();
  if (!token) return { ok: false };
  try {
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${meta.result.file_path}`);
    if (!res.ok) return { ok: false };
    return {
      ok: true,
      bytes: new Uint8Array(await res.arrayBuffer()),
      path: meta.result.file_path,
    };
  } catch {
    return { ok: false };
  }
}
