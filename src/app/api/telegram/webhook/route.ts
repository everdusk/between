import { notificationChoice, setNotificationChoice } from "@/lib/notification-preferences";
import { rememberPurchase } from "@/lib/return-activity";
import { rememberIncomingMessage } from "@/lib/evening-checkin-server";
import { NextResponse } from "next/server";
import { recordBotStep } from "@/lib/registration-analytics-server";
import { trackMessengerStart } from "@/lib/acquisition-server";
import { landingStep } from "@/lib/landing-funnel";
import { localeFromTelegram, resolveBotLocale, type LocaleId } from "@/lib/i18n";
import { addCheckin, appendBotMessageToToday } from "@/lib/journal-server";
import { manualNote, voiceAccess } from "@/lib/bot-inbox";
import { formatPremiumStatus, translate } from "@/lib/messages";
import { moodCheckinReply } from "@/lib/mood-checkin";
import {
  forgetBotBlocked,
  getRedis,
  getUserTimezone,
  loadDeviceLocale,
  loadUserLocale,
  claimBotIntro,
  claimPaymentCharge,
  loadWeekAccess,
  redisConfigured,
  releasePaymentCharge,
  rememberBotBlocked,
  saveDeviceLocale,
  rememberUser,
  saveWeekAccess,
  takeBriefAttempt,
} from "@/lib/redis";
import {
  analyticsRedis,
  formatAnalyticsReport,
  isAnalyticsOwner,
  loadAnalyticsReport,
  recordPaidAnalytics,
  trackServerEvent,
} from "@/lib/analytics";
import { isReviewOwner } from "@/lib/review-owner";
import { telegramReplyTarget, type TelegramReplyMessage } from "@/lib/companion-reply";
import { registerCompanionStart } from "@/lib/companion-credits";
import { companionPaid, sendCreditInfo } from "@/lib/companion-credit-message";
import { trackIntent } from "@/lib/analytics";
import { companionWelcome } from "@/lib/companion-intake";
import { handleCompanion } from "@/lib/companion-server";
import { forgetCommand } from "@/lib/companion-forget";
import { parseCompanionReminderManagement } from "@/lib/companion-reminder";
import { handleForget } from "@/lib/companion-forget-server";
import { linkCodeFromStart, loginTokenFromStart } from "@/lib/web-account";
import { claimTelegramLink, finishTelegramLogin, resolveJournalId } from "@/lib/web-account-store";
import {
  finishOnboarding,
} from "@/lib/onboarding-flow";
import {
  isLandingStart,
  rememberLandingSource,
  startPayload,
} from "@/lib/landing";
import { botFunnelBlock, trackBotFunnel } from "@/lib/bot-funnel";
import { loadPollDay, rememberQuietChat } from "@/lib/poll-day";
import { reconcileSbpPayments } from "@/lib/sbp-live";
import { handlePaywallButton, sendTelegramPaywall } from "@/lib/telegram-paywall";
import { appUrl } from "@/lib/telegram-auth";
import { sessionTabUrl, subscribeTabUrl } from "@/lib/launch-section";
import { welcomeCaption } from "@/lib/welcome-text";
import { applyPause, ensureTrial, sessionMenu } from "@/lib/trial-bot";
import { formatLongDate } from "@/lib/dates";
import { todayInTimeZone, zonedParts } from "@/lib/zoned";
import {
  downloadTelegramFile,
  isBotCommand,
  miniAppKeyboard,
  onboardReplyMarkup,
  sendTelegramWelcome,
  parseFeelingCallback,
  blockedTelegramUser,
  returnedTelegramUser,
  ensureTelegramBlocks,
  publishBotCommands,
  telegramRequest,
  sendCompanionMessage,
} from "@/lib/telegram-bot";
import {
  VOICE_DAILY_LIMIT,
  transcribeVoice,
  voiceFileName,
  voiceKeyReady,
  voiceNoteBody,
  voiceReplyPreview,
} from "@/lib/voice";
import {
  accessForUser,
  grantStackedPlan,
  planFromPayload,
  settledStarPlan,
  starsChargeAccepted,
} from "@/lib/week-access";

type TelegramChat = { id: number; type?: string };
type TelegramUser = {
  id: number;
  first_name?: string;
  username?: string;
  language_code?: string;
};
type SuccessfulPayment = {
  is_recurring?: boolean;
  is_first_recurring?: boolean;
  currency?: string;
  total_amount?: number;
  invoice_payload?: string;
  telegram_payment_charge_id?: string;
  subscription_expiration_date?: number;
};
type TelegramMedia = {
  file_id: string;
  mime_type?: string;
  file_size?: number;
};
type TelegramMessage = {
  date?: number;
  message_id: number;
  reply_to_message?: TelegramReplyMessage;
  quote?: { text: string; is_manual?: boolean };
  text?: string;
  caption?: string;
  photo?: unknown[];
  media_group_id?: string;
  voice?: TelegramMedia;
  audio?: TelegramMedia;
  chat: TelegramChat;
  from?: TelegramUser;
  successful_payment?: SuccessfulPayment;
};
type TelegramCallback = {
  id: string;
  from: TelegramUser;
  data?: string;
  message?: { message_id: number; chat: TelegramChat };
};
type PreCheckoutQuery = {
  id: string;
  from: TelegramUser;
  currency?: string;
  total_amount?: number;
  invoice_payload?: string;
};
type TelegramUpdate = {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallback;
  pre_checkout_query?: PreCheckoutQuery;
  my_chat_member?: {
    chat?: { id?: number; type?: string };
    from?: { id?: number; username?: string };
    old_chat_member?: { status?: string };
    new_chat_member?: { status?: string };
  };
};

function botToken(): string | null {
  return process.env.BOT_TOKEN?.trim() || null;
}

function verifyWebhookSecret(req: Request): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expected) return process.env.NODE_ENV !== "production";
  const got = req.headers.get("x-telegram-bot-api-secret-token");
  return got === expected;
}

async function localesFor(user: TelegramUser | undefined): Promise<{
  reply: LocaleId;
  greeting: LocaleId;
}> {
  const code = user?.language_code;
  const seen = localeFromTelegram(code);
  const owner = user?.id && redisConfigured() ? await resolveJournalId(user.id) : null;
  if (owner && seen) await saveDeviceLocale(owner, seen);
  const selected = owner ? await loadUserLocale(owner) : null;
  const device = seen ?? (owner ? await loadDeviceLocale(owner) : null);
  const reply = resolveBotLocale(selected, device, code);
  return { reply, greeting: reply };
}



export const maxDuration = 180;

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "between-telegram-webhook",
    redis: redisConfigured(),
    botToken: Boolean(botToken()),
  });
}

async function handleCallback(callback: TelegramCallback) {
  if (callback.data?.startsWith("premium:")) return handlePaywallButton({ ...callback, data: callback.data });
  if (callback.data?.startsWith("ci:")) {
    await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
    const message = callback.message;
    if (message?.chat.type !== "private" || message.chat.id !== callback.from.id) return;
    await handleCompanion({
      userId: callback.from.id,
      username: callback.from.username,
      messageId: message.message_id,
      action: { id: callback.id, data: callback.data },
      text: "",
      say: (text, rows) => telegramRequest("sendMessage", {
        chat_id: message.chat.id, text, reply_markup: rows ? onboardReplyMarkup(rows) : undefined,
      }),
    });
    return;
  }
  if (callback.from?.id && notificationChoice(callback.data ?? "")) {
    const { reply } = await localesFor(callback.from);
    const owner = await resolveJournalId(callback.from.id);
    const text = await setNotificationChoice(owner, callback.data!, reply);
    await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
    if (text && callback.message) await telegramRequest("editMessageText", {
      chat_id: callback.message.chat.id, message_id: callback.message.message_id, text,
      reply_markup: { inline_keyboard: [] },
    });
    return;
  }
  if (callback.data?.startsWith("ob:") && callback.from?.id) {
    const { greeting } = await localesFor(callback.from);
    const owner = await resolveJournalId(callback.from.id);
    await finishOnboarding(owner);
    await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
    if (callback.message) await telegramRequest("editMessageText", {
      chat_id: callback.message.chat.id,
      message_id: callback.message.message_id,
      text: welcomeCaption(greeting),
      reply_markup: miniAppKeyboard(appUrl(), greeting),
    });
    return;
  }
  if ((callback.data === "ps:1" || callback.data === "ps:0" || callback.data === "pay:later") && callback.from?.id) {
    const { reply } = await localesFor(callback.from);
    await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
    if (callback.data === "pay:later" || !callback.message) return;
    const owner = await resolveJournalId(callback.from.id);
    const text = await applyPause(
      owner,
      { id: callback.from.id, username: callback.from.username },
      callback.data === "ps:1",
      reply,
    );
    await telegramRequest("sendMessage", {
      chat_id: callback.message.chat.id,
      text,
      reply_markup: miniAppKeyboard(appUrl(), reply),
    });
    return;
  }
  const login = /^lin:([a-z0-9]{32})$/i.exec(callback.data ?? "");
  if (login && callback.from?.id) {
    await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
    const { reply } = await localesFor(callback.from).catch(() => ({
      reply: resolveBotLocale(null, null, callback.from?.language_code),
    }));
    const account = await finishTelegramLogin(login[1].toLowerCase(), callback.from.id, callback.from.username).catch(() => {
      console.error("Telegram login confirmation could not be saved");
      return null;
    });
    if (account) {
      if (callback.from.username?.toLowerCase() === "aliatorovskaia") {
        await isReviewOwner({messenger:"telegram",telegramUserId:callback.from.id,telegramUsername:callback.from.username});
      }
      recordBotStep("telegram", login[1].toLowerCase(), "bot_confirmed", callback.from.id, callback.from.username);
    }
    const text = translate(reply, account ? "botLoginOk" : "webTgLoginFail");
    const edited = callback.message && await telegramRequest("editMessageText", {
      chat_id: callback.message.chat.id,
      message_id: callback.message.message_id,
      text,
      reply_markup: { inline_keyboard: [] },
    });
    if (!edited) await telegramRequest("sendMessage", { chat_id: callback.from.id, text });
    return;
  }
  const parsed = callback.data ? parseFeelingCallback(callback.data) : null;
  if (!parsed || !callback.from?.id) {
    await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
    return;
  }
  const { reply } = await localesFor(callback.from);

  if (!botToken() || !redisConfigured()) {
    await telegramRequest("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: translate(reply, "botCheckinNotReady"),
      show_alert: true,
    });
    return;
  }

  try {
    await addCheckin(callback.from.id, parsed.slot, parsed.feeling);
    await trackServerEvent({
      userId: callback.from.id,
      event: "mood",
      messenger: "telegram",
      username: callback.from.username,
    });
    await telegramRequest("answerCallbackQuery", { callback_query_id: callback.id });
    if (callback.message) {
      await telegramRequest("editMessageText", {
        chat_id: callback.message.chat.id,
        message_id: callback.message.message_id,
        text: moodCheckinReply(reply, parsed.feeling),
      });
    }
  } catch {
    await telegramRequest("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: translate(reply, "botCheckinFail"),
      show_alert: true,
    });
  }
}

async function handlePreCheckout(query: PreCheckoutQuery) {
  const plan = planFromPayload(query.invoice_payload);
  const ours = Boolean(
    plan &&
      starsChargeAccepted(plan, query.currency, query.total_amount),
  );
  const { reply } = await localesFor(query.from);
  await telegramRequest("answerPreCheckoutQuery", {
    pre_checkout_query_id: query.id,
    ok: ours,
    ...(ours ? {} : { error_message: translate(reply, "botInvoiceForeign") }),
  });
  if (ours) await trackIntent("telegram",query.from.id,"checkout",query.from.username);
}

async function handlePayment(message: TelegramMessage) {
  const payment = message.successful_payment;
  const userId = message.from?.id;
  if (!payment || !userId) return;
  const plan = settledStarPlan(payment.invoice_payload, payment.currency, payment.total_amount);
  if (!plan) return;
  const chargeId = payment.telegram_payment_charge_id?.trim() ?? "";
  if (!chargeId) return;
  const renewal = payment.is_recurring && !payment.is_first_recurring;
  const claimed = await claimPaymentCharge(chargeId);
  let paidUntil = "";
  if (claimed) {
    try {
      const owner = await resolveJournalId(userId);
      const current = await loadWeekAccess(owner);
      const next = grantStackedPlan(current, plan, new Date(), payment.subscription_expiration_date);
      await saveWeekAccess(owner, next);
      paidUntil = next.paidUntil ?? "";
      if (!renewal) {
        await rememberPurchase(owner, "telegram", Date.now());
      }
    } catch (error) {
      await releasePaymentCharge(chargeId);
      throw error;
    }
  }
  if (!renewal) await recordPaidAnalytics(userId, chargeId, new Date(), message.from?.username, plan);
  if (!claimed) return;

  const { reply } = await localesFor(message.from);
  const endKey = paidUntil
    ? zonedParts(new Date(paidUntil), await getUserTimezone(await resolveJournalId(userId))).dateKey
    : "";
  await telegramRequest("sendMessage", {
    chat_id: message.chat.id,
    text: translate(reply, "botWeekPaid", { date: endKey ? formatLongDate(endKey, reply) : "" }),
    reply_markup: miniAppKeyboard(appUrl(), reply),
  });
}

async function handleVoice(
  message: TelegramMessage,
  media: TelegramMedia,
  reply: LocaleId,
  keyboard: ReturnType<typeof miniAppKeyboard>,
): Promise<boolean> {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const say = (text: string) =>
    telegramRequest("sendMessage", { chat_id: chatId, text, reply_markup: keyboard });

  if (!userId || !botToken() || !redisConfigured()) {
    await say(translate(reply, "botNotReady"));
    return false;
  }

  const note = manualNote(message.caption);
  const owner = await resolveJournalId(userId);
  if (note === null) {
    const access = await voiceAccess("telegram", owner, userId, message.from?.username);
    if (access === "limited") await telegramRequest("sendMessage", { chat_id: chatId, text: "Бесплатные ответы закончились." });
    if (access === "offer") await sendTelegramPaywall(userId, true, message.from?.username);
    if (access !== "chat") return false;
  }

  if ((media.file_size ?? 0) > 20 * 1024 * 1024) {
    await say(translate(reply, "botVoiceFail"));
    return false;
  }

  if (!voiceKeyReady()) {
    await say(translate(reply, "botVoiceNoKey"));
    return false;
  }

  const file = await downloadTelegramFile(media.file_id);
  if (!file.ok || file.bytes.byteLength === 0 || file.bytes.byteLength > 20 * 1024 * 1024) {
    await say(translate(reply, "botVoiceFail"));
    return false;
  }

  const tz = await getUserTimezone(userId);
  const allowed = await takeBriefAttempt(userId, todayInTimeZone(tz), VOICE_DAILY_LIMIT, "voice");
  if (!allowed) {
    await say(translate(reply, "botVoiceLimit"));
    return false;
  }

  const heard = await transcribeVoice({
    bytes: file.bytes,
    filename: voiceFileName(file.path, media.mime_type),
    language: reply,
  });
  if (!heard.ok) {
    const key =
      heard.reason === "forbidden"
        ? "botVoiceForbidden"
        : heard.reason === "empty"
          ? "botVoiceEmpty"
          : heard.reason === "nokey"
            ? "botVoiceNoKey"
            : "botVoiceFail";
    await say(translate(reply, key));
    return false;
  }

  const body = voiceNoteBody(heard.text, note ?? message.caption);
  if (!body) {
    await say(translate(reply, "botVoiceEmpty"));
    return false;
  }

  if (note === null) {
    const handled = await handleCompanion({
      userId, username: message.from?.username, messageId: message.message_id, text: body,
      openIfMissing: true, replyTo: telegramReplyTarget(message),
      say: (text, rows) => sendCompanionMessage({
        chat_id: chatId, text, reply_markup: rows ? onboardReplyMarkup(rows) : undefined,
      }),
    });
    if (!handled) await say(translate(reply, "botNotReady"));
    return false;
  }
  try {
    await appendBotMessageToToday(userId, body);
    await trackServerEvent({
      userId,
      event: "note",
      messenger: "telegram",
      username: message.from?.username,
    });
    await say(translate(reply, "botVoiceSaved", { text: voiceReplyPreview(body) }));
    return true;
  } catch {
    await say(translate(reply, "botSaveFail"));
    return false;
  }
}

async function deliverCompanionText(message: TelegramMessage, userId: number, text: string, reply: LocaleId, safetyOnly = false) {
  const chatId = message.chat.id;
  const handled = await handleCompanion({
    safetyOnly,
    userId, username: message.from?.username, messageId: message.message_id, text,
    openIfMissing: true, replyTo: telegramReplyTarget(message),
    say: (answer, rows) => sendCompanionMessage({ chat_id: chatId, text: answer, reply_markup: rows ? onboardReplyMarkup(rows) : undefined }),
  });
  if (!handled && !safetyOnly) await telegramRequest("sendMessage", { chat_id: chatId, text: translate(reply, "botNotReady") });
  return handled;
}

export async function POST(req: Request) {
  if (!verifyWebhookSecret(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = (await req.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }

  if (update.callback_query?.data?.startsWith("lin:")) {
    await handleCallback(update.callback_query);
    return NextResponse.json({ ok: true });
  }
  await publishBotCommands();
  await ensureTelegramBlocks();

  if (update.my_chat_member) {
    const blocked = blockedTelegramUser(update.my_chat_member);
    if (blocked) {
      await rememberBotBlocked(blocked.id);
      await trackServerEvent({
        userId: blocked.id,
        event: "block",
        messenger: "telegram",
        username: blocked.username,
      });
    } else {
      const returned = returnedTelegramUser(update.my_chat_member);
      if (returned) {
        await forgetBotBlocked(returned.id);
        await landingStep("telegram", returned.id, "unblock", process.env.BOT_TOKEN?.trim() ?? "");
      }
    }
    return NextResponse.json({ ok: true });
  }

  if (update.pre_checkout_query) {
    await handlePreCheckout(update.pre_checkout_query);
    return NextResponse.json({ ok: true });
  }

  if (update.callback_query) {
    if (update.callback_query.from?.id) {
      const { from, message } = update.callback_query;
      if (message?.chat.type === "private" && message.chat.id === from.id) {
        await rememberIncomingMessage(await resolveJournalId(from.id), Date.now(), from.first_name, "telegram");
      }
      await forgetBotBlocked(update.callback_query.from.id);
      await rememberQuietChat(update.callback_query.from.id, update.callback_query.from.username, "telegram");
    }
    await handleCallback(update.callback_query);
    return NextResponse.json({ ok: true });
  }

  const message = update.message;
  if (!message?.chat?.id) {
    return NextResponse.json({ ok: true });
  }

  if (message.successful_payment) {
    await handlePayment(message);
    return NextResponse.json({ ok: true });
  }

  if (message.chat.type && message.chat.type !== "private") {
    return NextResponse.json({ ok: true });
  }

  if (message.from?.id) {
    if (message.from.id === message.chat.id) {
      await rememberIncomingMessage(await resolveJournalId(message.from.id), message.date ? message.date * 1000 : Date.now(), message.from.first_name, "telegram");
    }
    await forgetBotBlocked(message.from.id);
    await rememberQuietChat(message.from.id, message.from.username, "telegram");
  }

  const text = (message.text ?? "").trim();
  const chatId = message.chat.id;
  const userId = message.from?.id;
  const { reply, greeting } = await localesFor(message.from);
  if (userId === chatId && forgetCommand(text)) {
    await handleForget(chatId, message.message_id, telegramReplyTarget(message));
    return NextResponse.json({ ok: true });
  }
  const note = manualNote(text);
  if (note === null && userId === chatId && parseCompanionReminderManagement(text) && await handleCompanion({
    userId, username: message.from?.username, messageId: message.message_id, text,
    say: answer => telegramRequest("sendMessage", { chat_id: chatId, text: answer }),
  })) return NextResponse.json({ ok: true });
  const keyboard = miniAppKeyboard(appUrl(), reply);
  const media = message.voice ?? message.audio;

  if (media) {
    const saved = await handleVoice(message, media, reply, keyboard);
    if (saved && userId) await trackBotFunnel({ userId, messenger: "telegram", username: message.from?.username, choice: { step: "note" } });
    return NextResponse.json({ ok: true });
  }

  if (!text) {
    if (userId === chatId && message.photo?.length) {
      // Mark the album even if its first photo has an urgent caption.
      // Delivery of urgent text never depends on winning the notice lock.
      const album = message.media_group_id;
      const redis = album && getRedis();
      const firstPhoto = redis
        ? Promise.resolve(redis.set(`between:photo-notice:${chatId}:${album}`, 1, { nx: true, ex: 120 })).catch(() => false)
        : true;
      const caption = message.caption?.trim();
      const handled = caption && await deliverCompanionText(message, userId, caption, reply, true);
      if (await firstPhoto && !handled) {
        await telegramRequest("sendMessage", { chat_id: chatId, text: translate(reply, "botImageUnsupported") });
      }
    }
    return NextResponse.json({ ok: true });
  }

  if (isBotCommand(text, "start") || isBotCommand(text, "help")) {
    const redis = getRedis();
    const starting = isBotCommand(text, "start");
    const payload = startPayload(text);
    const referralBonus = starting && userId && redis && await registerCompanionStart(redis, userId, payload, message.message_id);
    const loginToken = loginTokenFromStart(payload ?? "");
    if (loginToken && userId) {
      recordBotStep("telegram", loginToken, "bot_started", userId, message.from?.username);
      await telegramRequest("sendMessage", {
        chat_id: chatId,
        text: translate(reply, "botLoginAsk"),
        reply_markup: {
          inline_keyboard: [[{ text: translate(reply, "botLoginYes"), callback_data: `lin:${loginToken}` }]],
        },
      });
      return NextResponse.json({ ok: true });
    }
    const linkCode = linkCodeFromStart(payload ?? "");
    if (linkCode && userId) {
      const linked = await claimTelegramLink(linkCode, userId, message.from?.username);
      const key = linked === "ok" ? "botLinkOk" : linked === "taken" ? "botLinkTaken" : "botLinkBad";
      await telegramRequest("sendMessage", {
        chat_id: chatId,
        text: translate(reply, key),
        reply_markup: keyboard,
      });
      await trackServerEvent({
        userId,
        event: "visit",
        messenger: "telegram",
        username: message.from?.username,
      });
      return NextResponse.json({ ok: true });
    }
    if (userId && starting) await trackMessengerStart({ payload, messenger: "telegram", userId, username: message.from?.username });
    if (userId && isLandingStart(text)) {
      const redis = getRedis();
      if (redis) {
        try {
          await rememberLandingSource(redis, userId);
        } catch {
          // The greeting still goes out if the mark cannot be stored.
        }
      }
    }
    if (userId && starting) {
      await rememberUser(userId);
      await ensureTrial(await resolveJournalId(userId));
      await trackServerEvent({
        userId,
        event: "visit",
        messenger: "telegram",
        username: message.from?.username,
      });
      await trackBotFunnel({ userId, messenger: "telegram", username: message.from?.username, choice: { step: "start" } });
      if (await handleCompanion({
        userId, username: message.from?.username, messageId: message.message_id, text: "", start: true,
        restartIntake: payload === "onboarding",
        say: (answer, rows) => telegramRequest("sendMessage", {
          chat_id: chatId,
          text: referralBonus ? answer + "\n\nТы по приглашению 🤍 Тебе и другу добавилось по 10 ответов. Твой баланс — /balance." : answer,
          reply_markup: rows ? onboardReplyMarkup(rows) : undefined,
        }),
      })) {
        await claimBotIntro(userId);
        return NextResponse.json({ ok: true });
      }
    }
    await sendTelegramWelcome(chatId, starting ? welcomeCaption(greeting) : companionWelcome + "\n\n/balance — остаток ответов · /invite — пригласить друга · /premium — подписка", keyboard);
    return NextResponse.json({ ok: true });
  }

  if (userId && (isBotCommand(text, "balance") || isBotCommand(text, "invite"))) {
    const redis = getRedis();
    if (!redis) throw new Error("companion credits unavailable");
    const paid = await companionPaid(await resolveJournalId(userId), userId, message.from?.username);
    await sendCreditInfo(redis, userId, isBotCommand(text, "balance") ? "balance" : "invite", paid);
    return NextResponse.json({ ok: true });
  }

  if (userId && (isBotCommand(text, "journal") || /^открой дневник[.!]?$/iu.test(text))) {
    await telegramRequest("sendMessage", { chat_id: chatId, text: "Вот твой дневник.", reply_markup: keyboard });
    return NextResponse.json({ ok: true });
  }

  if (isBotCommand(text, "sessions")) {
    if (!userId || !redisConfigured()) {
      await telegramRequest("sendMessage", {
        chat_id: chatId,
        text: translate(reply, "botNotReady"),
        reply_markup: keyboard,
      });
      return NextResponse.json({ ok: true });
    }
    const owner = await resolveJournalId(userId);
    const menu = await sessionMenu(owner, { id: userId, username: message.from?.username }, reply);
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: menu.text,
      reply_markup: {
        inline_keyboard: menu.rows.map((row) =>
          row.map((button) =>
            button.data === "ps:edit"
              ? { text: button.text, web_app: { url: sessionTabUrl(appUrl()) } }
              : { text: button.text, callback_data: button.data },
          ),
        ),
      },
    });
    return NextResponse.json({ ok: true });
  }

  if (isBotCommand(text, "premium")) {
    if (!userId || !botToken() || !redisConfigured()) {
      await telegramRequest("sendMessage", {
        chat_id: chatId,
        text: translate(reply, "botNotReady"),
        reply_markup: keyboard,
      });
      return NextResponse.json({ ok: true });
    }
    const owner = await resolveJournalId(userId);
    const loaded = await loadWeekAccess(owner);
    const resolved = accessForUser(
      loaded,
      { id: userId, username: message.from?.username },
      process.env.WEEK_EXEMPT_USER_IDS,
      new Date(),
    );
    if (resolved.changed) await saveWeekAccess(owner, resolved.record);
    if (resolved.view.status !== "paid") {
      await sendTelegramPaywall(chatId, false, message.from?.username);
      return NextResponse.json({ ok: true });
    }
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: formatPremiumStatus(reply, resolved.view) + (resolved.view.premium === "timed"
        ? (reply === "ru" ? "\n\nЕсли платишь ежемесячно в Stars, сначала отключи продление в Telegram → «Мои звёзды» → «Подписки». Затем можно выбрать другой тариф." : "\n\nFor monthly Stars, cancel renewal in Telegram → My Stars → Subscriptions before choosing another plan.")
        : ""),
      reply_markup: { inline_keyboard: [[{
        text: reply === "ru" ? "Управлять подпиской" : "Manage subscription",
        web_app: { url: subscribeTabUrl(appUrl()) },
      }]] },
    });
    return NextResponse.json({ ok: true });
  }

  if (isBotCommand(text, "stats")) {
    const owners = process.env.ANALYTICS_OWNERS ?? "aliatorovskaia";
    if (!isAnalyticsOwner(message.from?.username, owners)) {
      await telegramRequest("sendMessage", {
        chat_id: chatId,
        text: translate(reply, "botUnknown"),
        reply_markup: keyboard,
      });
      return NextResponse.json({ ok: true });
    }
    try {
      await reconcileSbpPayments();
    } catch {
      // The report still renders when a replay cannot reach YooKassa.
    }
    const redis = analyticsRedis();
    const stats = redis
      ? formatAnalyticsReport(await loadAnalyticsReport(redis))
      : "Счётчики ещё не пишутся.";
    const funnel = await botFunnelBlock();
    let digest = "";
    try {
      digest = `\n\n${await loadPollDay()}`;
    } catch {
      digest = "";
    }
    const text = `${funnel ? `${stats}\n\n${funnel}` : stats}${digest}`;
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text,
      reply_markup: keyboard,
    });
    return NextResponse.json({ ok: true });
  }

  if (isBotCommand(text, "paysupport")) {
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: translate(reply, "botPaySupport"),
      reply_markup: keyboard,
    });
    return NextResponse.json({ ok: true });
  }

  if (text.startsWith("/") && note === null) {
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: translate(reply, "botUnknown"),
      reply_markup: keyboard,
    });
    return NextResponse.json({ ok: true });
  }

  if (!botToken() || !redisConfigured()) {
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: translate(reply, "botNotReady"),
      reply_markup: keyboard,
    });
    return NextResponse.json({ ok: true });
  }

  if (!userId) {
    return NextResponse.json({ ok: true });
  }

  if (note === null) {
    await deliverCompanionText(message, userId, text, reply);
    return NextResponse.json({ ok: true });
  }
  if (!note) {
    await telegramRequest("sendMessage", { chat_id: chatId, text: reply === "ru" ? "Напиши текст записи после /note." : "/note …" });
    return NextResponse.json({ ok: true });
  }
  try {
    await appendBotMessageToToday(userId, note);
    await trackServerEvent({
      userId,
      event: "note",
      messenger: "telegram",
      username: message.from?.username,
    });
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: translate(reply, "botSaved"),
      reply_markup: keyboard,
    });
    await trackBotFunnel({ userId, messenger: "telegram", username: message.from?.username, choice: { step: "note" } });
  } catch {
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: translate(reply, "botSaveFail"),
      reply_markup: keyboard,
    });
  }

  return NextResponse.json({ ok: true });
}
