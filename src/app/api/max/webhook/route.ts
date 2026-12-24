import { notificationChoice, setNotificationChoice } from "@/lib/notification-preferences";
import { sendMaxPaywall } from "@/lib/max-paywall";
import { handleMaxCompanion, maxCreditNotice, maxExchange } from "@/lib/companion-max";
import { maxCompanionKey } from "@/lib/companion-server";
import { rememberIncomingMessage } from "@/lib/evening-checkin-server";
import { NextResponse } from "next/server";
import { recordBotStep } from "@/lib/registration-analytics-server";
import { trackMessengerStart } from "@/lib/acquisition-server";
import { type LocaleId } from "@/lib/i18n";
import { addCheckinForOwner, appendBotMessageForOwner } from "@/lib/journal-server";
import { formatPremiumStatus, translate } from "@/lib/messages";
import { moodCheckinReply } from "@/lib/mood-checkin";
import {
  forgetBotBlocked,
  getRedis,
  getUserTimezone,
  loadWeekAccess,
  redisConfigured,
  rememberBotBlocked,
  rememberMessengerName,
  rememberUser,
  saveWeekAccess,
  takeBriefAttempt,
} from "@/lib/redis";
import {
  analyticsRedis,
  formatAnalyticsReport,
  isAnalyticsOwner,
  loadAnalyticsReport,
  trackServerEvent,
} from "@/lib/analytics";
import { loadPollDay, rememberQuietChat } from "@/lib/poll-day";
import { linkCodeFromStart, loginTokenFromStart, maxStorageId } from "@/lib/web-account";
import { claimMaxLink, finishMaxLogin, resolveMaxJournalId } from "@/lib/web-account-store";
import {
  finishOnboarding,
} from "@/lib/onboarding-flow";
import { botFunnelBlock, trackBotFunnel } from "@/lib/bot-funnel";
import { startPayload } from "@/lib/landing";
import { reconcileSbpPayments } from "@/lib/sbp-live";
import { isBotCommand } from "@/lib/telegram-bot";
import { welcomeCaption } from "@/lib/welcome-text";
import { applyPause, ensureTrial, sessionMenu } from "@/lib/trial-bot";
import { accessForUser, entriesOpen, maxAccessIdentity } from "@/lib/week-access";
import {
  answerMaxCallback,
  downloadMaxAudio,
  ensureMaxSubscription,
  feelingFromMaxPayload,
  isMaxPrivate,
  maxAudioName,
  maxAudioUrl,
  maxLoginKeyboard,
  maxOpenKeyboard,
  maxText,
  maxToken,
  maxUserId,
  maxUsername,
  maxWebhookSecretMatches,
  sendMaxMessage,
  sendMaxWelcome,
  type MaxKeyboard,
  type MaxUpdate,
} from "@/lib/max-bot";
import { todayInTimeZone } from "@/lib/zoned";
import {
  VOICE_DAILY_LIMIT,
  transcribeVoice,
  voiceKeyReady,
  voiceNoteBody,
  voiceReplyPreview,
} from "@/lib/voice";

export const maxDuration = 180;
const noteCommand = /^\/note(?:@\S+)?(?=\s|$)\s*/iu;

function verifyWebhookSecret(req: Request): boolean {
  return maxWebhookSecretMatches(
    req.headers.get("x-max-bot-api-secret"),
    process.env.MAX_WEBHOOK_SECRET,
  );
}

async function localesFor(userId: number): Promise<{
  reply: LocaleId;
  greeting: LocaleId;
  owner: string;
}> {
  return {
    owner: await resolveMaxJournalId(userId),
    reply: "ru",
    greeting: "ru",
  };
}

async function say(userId: number, text: string, keyboard?: MaxKeyboard, chatId?: number) {
  return sendMaxMessage(userId, text, keyboard, chatId);
}

export async function GET() {
  const subscription = maxToken() ? await ensureMaxSubscription() : { ok: false, reason: "no_token" };
  return NextResponse.json({
    ok: true,
    service: "between-max-webhook",
    redis: redisConfigured(),
    botToken: Boolean(maxToken()),
    username: Boolean(process.env.MAX_BOT_USERNAME?.trim()),
    subscribed: subscription.ok,
    subscription: subscription.reason,
  });
}

async function handleCallback(update: MaxUpdate, userId: number) {
  const callbackId = update.callback?.callback_id;
  if (!callbackId) return;
  const payload = update.callback?.payload ?? "";
  if (payload === "premium:open") {
    await answerMaxCallback(callbackId, null);
    await sendMaxPaywall(userId, undefined, maxUsername(update));
    return;
  }
  if (payload.startsWith("ci:")) {
    await answerMaxCallback(callbackId, null);
    if (!await handleMaxCompanion(update, userId, "")) await say(userId, "Для знакомства нажми /start.");
    return;
  }
  const { reply, owner } = await localesFor(userId);
  if (notificationChoice(payload)) {
    const text = await setNotificationChoice(owner, payload, reply);
    await answerMaxCallback(callbackId, text);
    return;
  }
  if (payload.startsWith("ob:")) {
    await finishOnboarding(owner);
    await answerMaxCallback(callbackId, welcomeCaption(reply, "max"));
    return;
  }
  if (payload === "ps:1" || payload === "ps:0" || payload === "pay:later") {
    if (payload === "pay:later") {
      await answerMaxCallback(callbackId, null);
      return;
    }
    const text = await applyPause(owner, maxAccessIdentity(userId, maxUsername(update)), payload === "ps:1", reply);
    await answerMaxCallback(callbackId, text);
    return;
  }
  const parsed = feelingFromMaxPayload(update.callback?.payload);
  if (!parsed || !maxToken() || !redisConfigured()) {
    await answerMaxCallback(callbackId, translate(reply, "botCheckinNotReady"));
    return;
  }
  try {
    const access = accessForUser(
      await loadWeekAccess(owner),
      maxAccessIdentity(userId, maxUsername(update)),
      process.env.WEEK_EXEMPT_USER_IDS,
      new Date(),
    );
    if (!entriesOpen(access.view.status)) {
      await answerMaxCallback(callbackId, translate(reply, "botEntryClosed"));
      return;
    }
    await addCheckinForOwner(owner, parsed.slot, parsed.feeling);
    await trackServerEvent({ userId, event: "mood", messenger: "max" });
    await answerMaxCallback(
      callbackId,
      moodCheckinReply(reply, parsed.feeling),
    );
  } catch {
    await answerMaxCallback(callbackId, translate(reply, "botCheckinFail"));
  }
}

async function handleVoice(
  update: MaxUpdate,
  userId: number,
  owner: string,
  url: string,
  caption: string,
  reply: LocaleId,
  username: string | undefined,
  keyboard?: MaxKeyboard,
): Promise<boolean> {
  if (!maxToken() || !redisConfigured()) {
    await say(userId, translate(reply, "botNotReady"), keyboard);
    return false;
  }
  const loaded = await loadWeekAccess(owner);
  const noteOnly = noteCommand.test(caption);
  // Numeric exemptions are Telegram ids. The MAX id is passed separately so it cannot collide.
  const resolved = accessForUser(
    loaded,
    maxAccessIdentity(userId, username),
    process.env.WEEK_EXEMPT_USER_IDS,
    new Date(),
  );
  if (resolved.changed) await saveWeekAccess(owner, resolved.record);
  if (resolved.view.status !== "trial" && resolved.view.status !== "paid" &&
      (noteOnly || !await getRedis()?.exists(maxCompanionKey(userId)))) {
    await say(userId, translate(reply, resolved.view.status === "locked" ? "botEntryClosed" : "botVoicePremium"), keyboard);
    return false;
  }
  if (!voiceKeyReady()) {
    await say(userId, translate(reply, "botVoiceNoKey"), keyboard);
    return false;
  }
  const bytes = await downloadMaxAudio(url);
  if (!bytes) {
    await say(userId, translate(reply, "botVoiceFail"), keyboard);
    return false;
  }
  const allowed = await takeBriefAttempt(owner, todayInTimeZone(await getUserTimezone(owner)), VOICE_DAILY_LIMIT, "voice");
  if (!allowed) {
    await say(userId, translate(reply, "botVoiceLimit"), keyboard);
    return false;
  }
  const heard = await transcribeVoice({
    bytes,
    filename: maxAudioName(url),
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
    await say(userId, translate(reply, key), keyboard);
    return false;
  }
  const body = voiceNoteBody(heard.text, caption.replace(noteCommand, ""));
  if (!body) {
    await say(userId, translate(reply, "botVoiceEmpty"), keyboard);
    return false;
  }
  if (!noteOnly && await handleMaxCompanion(update, userId, body)) return false;
  try {
    await appendBotMessageForOwner(owner, body);
    await trackServerEvent({ userId, event: "note", messenger: "max" });
    await say(userId, translate(reply, "botVoiceSaved", { text: voiceReplyPreview(body) }), keyboard);
    return true;
  } catch {
    await say(userId, translate(reply, "botSaveFail"), keyboard);
    return false;
  }
}

async function greet(
  update: MaxUpdate,
  userId: number,
  greeting: LocaleId,
  reply: LocaleId,
  username: string | undefined,
  chatId?: number,
) {
  const owner = await resolveMaxJournalId(userId);
  await ensureTrial(owner);
  if (!await handleMaxCompanion(update, userId, "", true)) {
    await sendMaxWelcome(userId, welcomeCaption(greeting, "max"), undefined, chatId);
  }
}


async function handleStart(
  update: MaxUpdate,
  userId: number,
  payload: string,
  username: string | undefined,
  greeting: LocaleId,
  reply: LocaleId,
  keyboard?: MaxKeyboard,
  chatId?: number,
) {
  await trackServerEvent({ userId, event: "visit", messenger: "max", username });
  const loginToken = loginTokenFromStart(payload);
  if (loginToken) {
    recordBotStep("max", loginToken, "bot_started", userId, username);
    await say(userId, translate(reply, "botLoginAsk"), maxLoginKeyboard(loginToken, reply), chatId);
    return;
  }
  const linkCode = linkCodeFromStart(payload);
  if (linkCode) {
    const linked = await claimMaxLink(linkCode, userId, username);
    const key = linked === "ok" ? "botLinkOk" : linked === "taken" ? "botLinkTakenMax" : "botLinkBad";
    await say(userId, translate(reply, key), keyboard, chatId);
    if (linked === "ok") await greet(update, userId, greeting, reply, username, chatId);
    return;
  }
  if (update.update_type === "bot_started" || isBotCommand(maxText(update), "start")) {
    await trackMessengerStart({ payload, messenger: "max", userId, username });
    await trackBotFunnel({ userId, messenger: "max", username, choice: { step: "start" } });
  }
  await greet(update, userId, greeting, reply, username, chatId);
}

export async function POST(req: Request) {
  if (!verifyWebhookSecret(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  let update: MaxUpdate;
  try {
    update = (await req.json()) as MaxUpdate;
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }

  const login = update.update_type === "message_callback" &&
    /^lin:([a-z0-9]{32})$/i.exec(update.callback?.payload ?? "");
  if (login && update.callback?.callback_id) {
    const userId = maxUserId(update);
    if (userId) {
      const account = await finishMaxLogin(login[1].toLowerCase(), userId, maxUsername(update)).catch(() => {
        console.error("MAX login confirmation could not be saved");
        return null;
      });
      if (account) recordBotStep("max", login[1].toLowerCase(), "bot_confirmed", userId, maxUsername(update));
      const text = translate("ru", account ? "botLoginOk" : "webMaxLoginFail");
      if (!(await answerMaxCallback(update.callback.callback_id, text))) await say(userId, text);
    }
    return NextResponse.json({ ok: true });
  }
  try {
    if (maxToken()) await ensureMaxSubscription();
    if (!isMaxPrivate(update)) return NextResponse.json({ ok: true });
    const userId = maxUserId(update);
    if (!userId) return NextResponse.json({ ok: true });
    if (redisConfigured()) {
      await rememberUser(maxStorageId(userId));
      await rememberMessengerName(maxStorageId(userId), maxUsername(update));
    }

    if (update.update_type === "bot_stopped") {
      await rememberBotBlocked(maxStorageId(userId));
      await trackServerEvent({ userId, event: "block", messenger: "max", username: maxUsername(update) });
      return NextResponse.json({ ok: true });
    }
    await forgetBotBlocked(maxStorageId(userId));
    await rememberQuietChat(userId, maxUsername(update), "max");

    if (update.update_type === "message_callback") {
      if (redisConfigured() && update.callback?.callback_id && !update.callback.payload?.startsWith("ci:"))
        await maxExchange(update, userId);
      await handleCallback(update, userId);
      return NextResponse.json({ ok: true });
    }

    const { reply, greeting, owner } = await localesFor(userId);
    if (update.update_type === "message_created" || update.update_type === "bot_started") {
      const sender = update.message?.sender ?? update.user;
      await rememberIncomingMessage(owner, update.timestamp || Date.now(), sender?.first_name ?? sender?.name);
    }
    const keyboard = maxOpenKeyboard(reply) ?? undefined;
    const username = maxUsername(update);
    const text = maxText(update);
    const audio = maxAudioUrl(update);
    // An intervening command breaks adjacency for a short answer to an exercise offer.
    if (update.update_type === "message_created" && redisConfigured() && text.startsWith("/") &&
        !isBotCommand(text, "start") && !isBotCommand(text, "help")) await maxExchange(update, userId);

    if (update.update_type === "bot_started") {
      await handleStart(update, userId, update.payload ?? "", username, greeting, reply, keyboard, update.chat_id);
      return NextResponse.json({ ok: true });
    }


    if (audio && !isBotCommand(text, "start") && !isBotCommand(text, "help")) {
      const saved = await handleVoice(update, userId, owner, audio, text, reply, username, keyboard);
      if (saved) await trackBotFunnel({ userId, messenger: "max", username, choice: { step: "note" } });
      return NextResponse.json({ ok: true });
    }

    if (!text) return NextResponse.json({ ok: true });

    if (isBotCommand(text, "start") || isBotCommand(text, "help")) {
      await handleStart(update, userId, isBotCommand(text, "start") ? startPayload(text) ?? "" : "", username, greeting, reply, keyboard, update.chat_id);
      return NextResponse.json({ ok: true });
    }

    if (isBotCommand(text, "journal")) {
      await say(userId, "Открыть дневник", keyboard);
      return NextResponse.json({ ok: true });
    }
    if (isBotCommand(text, "balance")) {
      await maxCreditNotice(userId, "balance", username);
      return NextResponse.json({ ok: true });
    }

    if (isBotCommand(text, "sessions")) {
      const menu = await sessionMenu(owner, maxAccessIdentity(userId, username), reply);
      const name = process.env.MAX_BOT_USERNAME?.trim().replace(/^@/, "") ?? "";
      const app = /^[A-Za-z0-9_]{3,64}$/.test(name);
      await say(
        userId,
        menu.text,
        {
          type: "inline_keyboard",
          payload: {
            buttons: menu.rows.map((row) =>
              row.map((button) =>
                button.data === "ps:edit" && app
                  ? { type: "open_app" as const, text: button.text, web_app: name, payload: "sessions" }
                  : { type: "callback" as const, text: button.text, payload: button.data },
              ),
            ),
          },
        },
        update.chat_id,
      );
      return NextResponse.json({ ok: true });
    }

    if (isBotCommand(text, "premium")) {
      if (!maxToken() || !redisConfigured()) {
        await say(userId, translate(reply, "botNotReady"), keyboard);
        return NextResponse.json({ ok: true });
      }
      const loaded = await loadWeekAccess(owner);
      const resolved = accessForUser(
        loaded,
        maxAccessIdentity(userId, username),
        process.env.WEEK_EXEMPT_USER_IDS,
        new Date(),
      );
      if (resolved.changed) await saveWeekAccess(owner, resolved.record);
      const status = formatPremiumStatus(reply, resolved.view);
      if (resolved.view.status === "paid") await say(userId, status, keyboard);
      else await sendMaxPaywall(userId, undefined, username);
      return NextResponse.json({ ok: true });
    }

    if (isBotCommand(text, "stats")) {
      const owners = process.env.ANALYTICS_OWNERS ?? "aliatorovskaia";
      if (!isAnalyticsOwner(username, owners)) {
        await say(userId, translate(reply, "botUnknown"), keyboard);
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
      await say(userId, text, keyboard);
      return NextResponse.json({ ok: true });
    }

    if (isBotCommand(text, "paysupport")) {
      await say(userId, translate(reply, "botPaySupportMax"), keyboard);
      return NextResponse.json({ ok: true });
    }

    const noteOnly = noteCommand.test(text);
    if (text.startsWith("/") && !noteOnly) {
      await say(userId, translate(reply, "botUnknown"), keyboard);
      return NextResponse.json({ ok: true });
    }

    if (!maxToken() || !redisConfigured()) {
      await say(userId, translate(reply, "botNotReady"), keyboard);
      return NextResponse.json({ ok: true });
    }

    if (!noteOnly && await handleMaxCompanion(update, userId, text)) return NextResponse.json({ ok: true });

    const note = text.replace(noteCommand, "").trim();
    if (!note) {
      await say(userId, "Напиши текст записи после /note.");
      return NextResponse.json({ ok: true });
    }
    const noteAccess = accessForUser(
      await loadWeekAccess(owner),
      maxAccessIdentity(userId, username),
      process.env.WEEK_EXEMPT_USER_IDS,
      new Date(),
    );
    if (!entriesOpen(noteAccess.view.status)) {
      await say(userId, translate(reply, "botEntryClosed") + (noteOnly ? "" : "\n\nНачать разговор с ИИ-компаньоном — /start."), keyboard, update.chat_id);
      return NextResponse.json({ ok: true });
    }

    try {
      await appendBotMessageForOwner(owner, note);
      await trackServerEvent({ userId, event: "note", messenger: "max" });
      await say(userId, translate(reply, "botSaved") + (noteOnly ? "" : "\n\nНачать разговор с ИИ-компаньоном — /start."), keyboard);
      await trackBotFunnel({ userId, messenger: "max", username, choice: { step: "note" } });
    } catch {
      await say(userId, translate(reply, "botSaveFail"), keyboard);
    }
  } catch (error) {
    console.error("max webhook", error instanceof Error ? error.message : "failed");
    return NextResponse.json({ ok: false }, { status: 503 });
  }

  return NextResponse.json({ ok: true });
}
