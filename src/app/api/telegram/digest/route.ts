import { dueCompanionQuestion } from "@/lib/companion-server";
import { botNotificationsPaused } from "@/lib/bot-notifications";
import { isReviewJournal } from "@/lib/review-owner";
import { withNotificationRun } from "@/lib/notification-run";
import { NextResponse } from "next/server";
import { scheduleAcquisitionSync } from "@/lib/acquisition-server";
import {
  DIGEST_BATCH,
  digestAction,
  digestChannel,
  duePoll,
  maxUserIdFromDigest,
  moodPollsOpen,
  nudgeText,
  pollText,
  slotForHour,
  type DigestRun,
} from "@/lib/digest";
import { resolveBotLocale } from "@/lib/i18n";
import {
  claimDigestSlot,
  getUserTimezone,
  listBlockedBots,
  listUserIds,
  loadDeviceLocale,
  loadUserLocale,
  loadUserStore,
  loadWeekAccess,
  redisConfigured,
  releaseDigestSlot,
  rememberBotBlocked,
  saveDigestRun,
} from "@/lib/redis";
import { resolveJournalId, resolveMaxJournalId } from "@/lib/web-account-store";
import {
  ensureMaxSubscription,
  maxFeelingKeyboard,
  sessionOpenKeyboard as maxSessionKeyboard,
  maxToken,
  sendMaxMessageDetail,
  type MaxKeyboard,
} from "@/lib/max-bot";
import { translate } from "@/lib/messages";
import { messengerUsername } from "@/lib/due-mood";
import { moodCheckinHours } from "@/lib/mood-history";
import { accessForUser, maxAccessIdentity } from "@/lib/week-access";
import { deliverCycle } from "@/lib/trial-dispatch";
import { pingsReduced, quietHour } from "@/lib/trial-cycle";
import { ensureTrial } from "@/lib/trial-bot";
import { sessionInviteDue, SESSION_INVITE_DAY, SESSION_INVITE_SLOT } from "@/lib/session-invite";
import { appUrl } from "@/lib/telegram-auth";
import { ensureTelegramBlocks, feelingKeyboard, sessionOpenKeyboard, telegramCall, telegramDeliveryBlocked } from "@/lib/telegram-bot";
import { zonedParts } from "@/lib/zoned";

/** The hourly run walks every user. The default function limit cut the tail of the list off. */
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = req.headers.get("authorization");
  return header === `Bearer ${secret}`;
}

type Tally = { sent: number; skipped: number; failed: number; error: number };

const EMPTY_TALLY: Tally = { sent: 0, skipped: 0, failed: 0, error: 0 };

async function deliverText(
  channel: "telegram" | "max",
  userId: string,
  maxId: number | null,
  text: string,
  keys: { max?: MaxKeyboard; telegram?: unknown },
): Promise<"ok" | "blocked" | "failed"> {
  if (channel === "max" && maxId) {
    const result = await sendMaxMessageDetail(maxId, text, keys.max);
    if (result.ok) return "ok";
    return result.blocked ? "blocked" : "failed";
  }
  const result = await telegramCall("sendMessage", {
    chat_id: Number(userId),
    text,
    ...(keys.telegram ? { reply_markup: keys.telegram } : {}),
  });
  if (result.ok) return "ok";
  return telegramDeliveryBlocked(result.description) ? "blocked" : "failed";
}

async function digestUser(
  userId: string,
  now: Date,
  channels: { telegram: boolean; max: boolean },
  blocked: Set<string>,
): Promise<Tally> {
  const channel = digestChannel(userId);
  if (!channel) return { ...EMPTY_TALLY, skipped: 1 };
  if (blocked.has(userId)) return { ...EMPTY_TALLY, skipped: 1 };
  if (channel === "telegram" && !channels.telegram) return { ...EMPTY_TALLY, skipped: 1 };
  if (channel === "max" && !channels.max) return { ...EMPTY_TALLY, skipped: 1 };
  const maxId = channel === "max" ? maxUserIdFromDigest(userId) : null;
  if (channel === "max" && !maxId) return { ...EMPTY_TALLY, skipped: 1 };

  const owner =
    channel === "max" && maxId
      ? await resolveMaxJournalId(maxId)
      : await resolveJournalId(Number(userId));
  await ensureTrial(owner, now);
  const timeZone = await getUserTimezone(owner);
  const clock = zonedParts(now, timeZone);
  if (quietHour(clock.hour)) return { ...EMPTY_TALLY, skipped: 1 };
  const result = await withNotificationRun(owner, clock.dateKey, clock.hour, async (): Promise<Tally> => {
    const store = await loadUserStore(owner);
    const locale =
      channel === "max"
        ? "ru"
        : resolveBotLocale(await loadUserLocale(owner), await loadDeviceLocale(owner), null);
    const username = await messengerUsername(userId, channel);
    const access = accessForUser(
      await loadWeekAccess(owner),
      channel === "max" && maxId
        ? maxAccessIdentity(maxId, username)
        : { id: Number(userId), username },
      process.env.WEEK_EXEMPT_USER_IDS,
      now,
    );
    const onboardingOpen = false;
    let cycleSent = 0;
    const sessionKeys = channel === "max" ? maxSessionKeyboard(locale) : null;
    if ((channel !== "max" || sessionKeys) && sessionInviteDue({ store, now, hour: clock.hour, status: access.view.status, paused: access.view.paused }) &&
        await claimDigestSlot(owner, SESSION_INVITE_DAY, SESSION_INVITE_SLOT, 365 * 86400)) {
      const delivery = await deliverText(channel, userId, maxId, translate(locale, "botSessionInvite"), {
        max: sessionKeys ?? undefined,
        telegram: sessionOpenKeyboard(appUrl(), locale),
      });
      if (delivery !== "ok") {
        await releaseDigestSlot(owner, SESSION_INVITE_DAY, SESSION_INVITE_SLOT);
        if (delivery === "blocked") await rememberBotBlocked(userId);
        return { ...EMPTY_TALLY, failed: 1 };
      }
      return { ...EMPTY_TALLY, sent: 1 };
    }
    if (!access.view.paused) {
      cycleSent += await deliverCycle({
        channel,
        userId,
        owner,
        maxId,
        record: access.record,
        status: access.view.status,
        store,
        plan: store.profile?.therapy === false ? null : store.sessionPlan,
        dateKey: clock.dateKey,
        hour: clock.hour,
        now,
        timeZone: timeZone ?? "Europe/Moscow",
        locale,
        onboardingOpen,
      });
    }
    if (cycleSent) return { ...EMPTY_TALLY, sent: cycleSent };
    const reduced = pingsReduced(access.record.openedAt, store.entries, now, store.notify.updatedAt);
    const pollsOpen = moodPollsOpen({
      onboardingOpen,
      paused: access.view.paused,
      status: access.view.status,
    });
    const pilot = channel === "telegram" && pollsOpen && store.notify.moodPolls && await isReviewJournal(owner);
    const hours = pilot && !reduced ? moodCheckinHours(store, clock.dateKey, timeZone) : undefined;
    const exact = !pollsOpen || reduced ? null : slotForHour(clock.hour, hours);
    const due = pollsOpen && !reduced && !exact ? duePoll({ store, dateKey: clock.dateKey, hour: clock.hour, hours }) : null;
    const slotName = exact ?? due;
    let companionSent = 0;
    if (pilot && clock.hour === 17) {
        const question = await dueCompanionQuestion(owner,clock.dateKey,store);
        if (question && await claimDigestSlot(owner,clock.dateKey,"companion-question")) {
          const delivery = await deliverText(channel,userId,maxId,question.text,{});
          if (delivery === "ok") { await question.delivered(); companionSent = 1; }
          else {
            await releaseDigestSlot(owner,clock.dateKey,"companion-question");
            if (delivery === "blocked") await rememberBotBlocked(userId);
          }
        }
    }
    const skip = {...EMPTY_TALLY, sent:companionSent, skipped:companionSent ? 0 : 1};
    if (!slotName || companionSent) return skip;

    const action = exact
      ? digestAction({
          localHour: clock.hour,
          dateKey: clock.dateKey,
          store,
          alreadySent: false,
          hours,
        })
      : due
        ? { type: "poll" as const, slot: due }
        : { type: "skip" as const };
    if (action.type === "skip") return skip;

    if (!await claimDigestSlot(userId, clock.dateKey, slotName)) return skip;
    const delivery =
      action.type === "poll"
        ? await deliverText(channel, userId, maxId, pollText(action.slot, locale), {
            max: maxFeelingKeyboard(action.slot, locale),
            telegram: feelingKeyboard(action.slot, locale),
          })
        : await deliverText(channel, userId, maxId, nudgeText(locale), {});

    if (delivery !== "ok") {
      await releaseDigestSlot(userId, clock.dateKey, slotName);
      if (delivery === "blocked") await rememberBotBlocked(userId);
      return { ...EMPTY_TALLY, failed: 1 };
    }
    return { ...EMPTY_TALLY, sent: 1 + companionSent };
  });
  return result ?? { ...EMPTY_TALLY, skipped: 1 };
}

async function runDigest() {
  if (botNotificationsPaused) {
    return NextResponse.json({ ok: true, paused: true, users: 0, sent: 0, skipped: 0, failed: 0, errors: 0, ms: 0 });
  }
  const channels = {
    telegram: Boolean(process.env.BOT_TOKEN?.trim()),
    max: Boolean(maxToken()),
  };
  if (!redisConfigured() || (!channels.telegram && !channels.max)) {
    return NextResponse.json({ ok: false, error: "server_not_configured" }, { status: 503 });
  }
  const started = Date.now();
  if (channels.telegram) await ensureTelegramBlocks();
  if (channels.max) await ensureMaxSubscription();

  const now = new Date();
  const [userIds, blocked] = await Promise.all([listUserIds(), listBlockedBots()]);
  const counts: Tally = { ...EMPTY_TALLY };

  for (let index = 0; index < userIds.length; index += DIGEST_BATCH) {
    const batch = userIds.slice(index, index + DIGEST_BATCH);
    const outcomes = await Promise.all(
      batch.map((userId) =>
        digestUser(userId, now, channels, blocked).catch((): Tally => ({ ...EMPTY_TALLY, error: 1 })),
      ),
    );
    for (const outcome of outcomes) {
      counts.sent += outcome.sent;
      counts.skipped += outcome.skipped;
      counts.failed += outcome.failed;
      counts.error += outcome.error;
    }
  }

  const run: DigestRun = {
    at: now.toISOString(),
    users: userIds.length,
    sent: counts.sent,
    skipped: counts.skipped,
    failed: counts.failed,
    errors: counts.error,
    ms: Date.now() - started,
  };
  try {
    await saveDigestRun(run);
  } catch {
    // The summary is a diagnostic. The polls already went out.
  }
  console.log("digest", JSON.stringify(run));

  return NextResponse.json({
    ok: true,
    users: run.users,
    sent: run.sent,
    skipped: run.skipped,
    failed: run.failed,
    errors: run.errors,
    ms: run.ms,
  });
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  scheduleAcquisitionSync();
  return runDigest();
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  scheduleAcquisitionSync();
  return runDigest();
}
