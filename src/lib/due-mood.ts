import { withNotificationRun } from "./notification-run";
import { botNotificationsPaused } from "./bot-notifications";
import type { CheckinSlot } from "./types";
import type { LocaleId } from "./i18n";
import { duePoll, moodPollsOpen, pollText } from "./digest";
import { maxFeelingKeyboard, sendMaxMessage } from "./max-bot";
import {
  claimDigestSlot,
  getUserTimezone,
  loadMessengerName,
  loadUserStore,
  loadWeekAccess,
  releaseDigestSlot,
  rememberMessengerName,
} from "./redis";
import { feelingKeyboard, telegramRequest } from "./telegram-bot";
import { pingsReduced, quietHour } from "./trial-cycle";
import { maxStorageId } from "./web-account";
import { accountIdForMax, accountIdForTelegram, loadAccount, resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { accessForUser, maxAccessIdentity, type WeekAccessIdentity } from "./week-access";
import { zonedParts } from "./zoned";
import { moodCheckinHours } from "./mood-history";
import { isReviewJournal } from "./review-owner";

/** Name the hourly run can match against the forever grant. The account wins when the chat has not spoken since. */
export async function messengerUsername(userId: string, channel: "telegram" | "max"): Promise<string | undefined> {
  const stored = await loadMessengerName(userId);
  if (channel === "telegram" && /^\d+$/.test(userId)) {
    const accountId = await accountIdForTelegram(Number(userId));
    const account = accountId ? await loadAccount(accountId) : null;
    return account?.telegramUsername || stored;
  }
  const max = /^max:(\d+)$/.exec(userId);
  if (!max) return stored;
  const accountId = await accountIdForMax(Number(max[1]));
  const account = accountId ? await loadAccount(accountId) : null;
  return account?.maxUsername || account?.telegramUsername || stored;
}

/** Latest unanswered mood question that the hourly run would still send. */
async function openDueSlot(
  owner: string,
  identity: WeekAccessIdentity,
  personalize = false,
): Promise<{ slot: CheckinSlot; dateKey: string; hour: number } | null> {
  const now = new Date();
  if (botNotificationsPaused) return null;
  const timeZone = await getUserTimezone(owner);
  const clock = zonedParts(now, timeZone);
  if (quietHour(clock.hour)) return null;
  const store = await loadUserStore(owner);
  const access = accessForUser(
    await loadWeekAccess(owner),
    identity,
    process.env.WEEK_EXEMPT_USER_IDS,
    now,
  );
  const pollsOpen = moodPollsOpen({
    onboardingOpen: false,
    paused: access.view.paused,
    status: access.view.status,
  });
  if (!pollsOpen || pingsReduced(access.record.openedAt, store.entries, now, store.notify.updatedAt)) return null;
  const hours = personalize && store.notify.moodPolls && await isReviewJournal(owner)
    ? moodCheckinHours(store, clock.dateKey, timeZone) : undefined;
  const slot = duePoll({ store, dateKey: clock.dateKey, hour: clock.hour, hours });
  if (!slot) return null;
  return { slot, dateKey: clock.dateKey, hour: clock.hour };
}

/**
 * The mood question that is already due today.
 * The hourly run used to see a MAX chat as id 0, so a forever grant looked locked and the question never left.
 * Writing to the bot sends the missed one, the same way Telegram does.
 */
export async function sendDueTelegramPoll(input: {
  chatId: number;
  userId: number;
  username?: string;
  locale: LocaleId;
}): Promise<void> {
  const spoken = input.username?.trim().replace(/^@/, "");
  if (spoken) await rememberMessengerName(input.userId, spoken);
  const owner = await resolveJournalId(input.userId);
  const username = spoken || (await loadMessengerName(input.userId));
  const due = await openDueSlot(owner, { id: input.userId, username }, true);
  if (!due) return;
  await withNotificationRun(owner, due.dateKey, due.hour, async () => {
    if (!(await claimDigestSlot(input.userId, due.dateKey, due.slot))) return { sent: 0 };
    const ok = await telegramRequest("sendMessage", {
      chat_id: input.chatId,
      text: pollText(due.slot, input.locale),
      reply_markup: feelingKeyboard(due.slot, input.locale),
  });
  if (!ok) await releaseDigestSlot(input.userId, due.dateKey, due.slot);
  return { sent: ok ? 1 : 0 };
  });
}

/** Same catch-up for a MAX dialog. The claim key matches the hourly run (`max:<id>`). */
export async function sendDueMaxPoll(input: {
  userId: number;
  username?: string;
  locale: LocaleId;
  chatId?: number;
}): Promise<void> {
  const storageId = maxStorageId(input.userId);
  const spoken = input.username?.trim().replace(/^@/, "");
  if (spoken) await rememberMessengerName(storageId, spoken);
  const owner = await resolveMaxJournalId(input.userId);
  const username = spoken || (await messengerUsername(storageId, "max"));
  const due = await openDueSlot(owner, maxAccessIdentity(input.userId, username));
  if (!due) return;
  await withNotificationRun(owner, due.dateKey, due.hour, async () => {
    if (!(await claimDigestSlot(storageId, due.dateKey, due.slot))) return { sent: 0 };
    const ok = await sendMaxMessage(
      input.userId,
      pollText(due.slot, input.locale),
      maxFeelingKeyboard(due.slot, input.locale),
      input.chatId,
    );
    if (!ok) await releaseDigestSlot(storageId, due.dateKey, due.slot);
    return { sent: ok ? 1 : 0 };
  });
}
