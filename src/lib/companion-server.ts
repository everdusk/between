import { needsCare } from "./companion-appraisal";
import { stageDelivery, confirmDelivery } from "./companion-delivery";
import { planConversationTurn } from "./companion-turn";
import { keepTopicOffer, bindFrame } from "./companion-response-plan";
import { reminderParts } from "./companion-reminder";
import { cleanReaction } from "./companion-author";
import { normalizeAitunnelKey } from "@/app/api/brief/route";
import { creditBalance, freeAnswers, reserveCredit, spendDeliveredCredit, walletKey } from "./companion-credits";
import { sinceTrialBoundary, trialSources } from "./companion-trial-topics";
import { companionPaid, sendCreditInfo } from "./companion-credit-message";
import { after } from "next/server";
import {
  applyCompanionNotes,
  applyCompanionProgressAnswer,
  applyCompanionMerge,
  appendCompanionTurn,
  trimCompanionHistory,
  withdrawRecall,
  currentConversationTurns,
  companionContext,
  companionFollowUpHasOutcome,
  companionFollowUpResolution,
  sameCompanionFollowUp,
  readCompanionAsked,
  labelLegacyCompanionFragments,
  companionProgressQuestions,
  companionWeek,
  sleepHistoryForFatigue,
  companionEntryPatch,
  emptyCompanion,
  explicitNote,
  readCompanionReply,
  recentCompanionNotes,
  recentMoodCheckin,
  saidProgressQuestion,
  searchableCompanionTurns,
  type CompanionState,
} from "./companion-memory";
import { confirmsOneHypothesis, readExchangeTags } from "./companion-memory-tags";
import { declinesDiaryMemory } from "./companion-diary-entry";
import { diaryDue, diaryPause, enqueueDiary, episodeDiaryEnabled, type DiaryTurn } from "./companion-diary-episodes";
import { asksMoodHistory, companionMoodHistory, moodHistoryReply } from "./mood-history";
import { assessCompanionSafety, followsIntentDenial, consentSupportContext, deliveredSafetyQuestion, filteredFoodRestrictionReply, lastSafetyReply, safetyHandoff, type PreviousSafety } from "./companion-safety";
import { saveCompanionReminder } from "./companion-reminder-server";
import { botNotificationsPaused } from "./bot-notifications";
import { attachExerciseCase, conversationPauseMinutes, cardTopicEnding, commitCardWork, linkCardTrial, linkCardTopics, planCardWork, switchRequest } from "./companion-card-work";
import { lostReplyContent, askCompanion, companionModelId, companionConversationModel, CompanionModelError, proofreadCompanionReply } from "./companion-model";
import { trackBotFunnel, type IntakeMark } from "./bot-funnel";
import { firstRequestTopics } from "./request-topics";
import { landingStep } from "./landing-funnel";
import { trialObserver } from "./trial-analytics";
import { practiceFooter } from "./companion-search";
import { asksForShortDraft, companionDisplayText, companionProductFeedback, retryContext, spaceReplySigh, unqualifiedMood, type CompanionReplyTarget } from "./companion-reply";
import { rememberAddress } from "./companion-address";
import { applyTesterEdit, proposeTesterRule, testerEdit } from "./companion-training";
import { goals, isGoal, hasRecurringSignal } from "./intake-goals";
import { advanceCompanionIntake, greetAfterIntake, prompts, type IntakeReply } from "./companion-intake";
import {
  getRedis,
  getUserTimezone,
  journalCacheId,
  readPrivateTextSnapshot,
  readUserStoreSnapshot,
  storeKey as journalStoreKey,
  takeBriefAttempt,
} from "./redis";
import { privateHashFieldKey, readPrivateJson, sealPrivateRecord } from "./private-storage";
import { normalizeStore } from "./migrate";
import { emptyStore, type JournalEntry, type TherapyStore } from "./types";
import { todayInTimeZone } from "./zoned";
import { isReviewOwner } from "./review-owner";
import { resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { maxStorageId } from "./web-account";
import { chooseSocialSticker, spaceReplyEmoji, type SocialSticker } from "./companion-stickers";
import { closingStickerDescription, sendCompanionSticker, startTelegramTyping } from "./telegram-bot";
import { exchangeEffects } from "./companion-forget";
import { diaryGeminiSearchKey, diarySearchKey } from "./diary-search-keys";
import { refreshDiarySearch, searchCompanionDiary, semanticDiaryQuery } from "./companion-diary-search";
import { turnQueryEncoder } from "./diary-embedding";
import { diaryRecallSubject, diaryTerms } from "./diary-search-terms";
import { conflictsWithDiarySubject } from "./diary-search-subject";
import { applyReflectionTurn, declinesConversationOffer, evaluationResumeAnchor, reconcileReflectionTopics, reachableThoughtStep, requestedExercise, reflectionContext, reflectionReplyAnchor } from "./companion-flow";
import {
  applyPersonalUpdates,
  clarifiedPersonalRule,
  explicitPersonalMemory,
  explicitPersonalRule,
  personalMemoryContext,
  personalMemoryReply,
  recalledPersonalExperience,
  readPersonalUpdates,
  requestedName,
} from "./companion-personal-memory";

import { companionStateKey as stateKey, maxCompanionKey } from "./bot-inbox";
export { maxCompanionKey };

type CompanionInput = {
  max?: { receiptId: string; mid?: number; notice: (kind: "fifth" | "empty") => Promise<void>;
    startTyping: () => (() => void) | undefined };
  userId: number;
  username?: string;
  messageId: number;
  action?: { id: string; data: string };
  text: string;
  replyTo?: CompanionReplyTarget;
  start?: boolean;
  openIfMissing?: boolean;
  safetyOnly?: boolean;
  restartIntake?: boolean;
  say: (reply: string, rows?: IntakeReply["rows"]) => Promise<boolean | number>;
};

export async function handleCompanion(input: CompanionInput): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  const metrics = trialObserver(redis, input.max ? "max" : "telegram", input.userId);
  try {
    return await processCompanion(input, redis, metrics);
  } catch (error) {
    metrics.fail(metrics.stage);
    throw error;
  } finally {
    metrics.finish();
  }
}

async function processCompanion(input: CompanionInput, redis: NonNullable<ReturnType<typeof getRedis>>,
  metrics: ReturnType<typeof trialObserver>): Promise<boolean> {
  const { userId, username, messageId, start, action, say } = input;
  let text = input.text;
  let reminderNotice: string | undefined;
  const max = input.max;
  const owner = await (max ? resolveMaxJournalId(userId) : resolveJournalId(userId));
  // Opening the MAX Mini App can move the journal to web:*, not the chat.
  const channelOwner = max ? maxStorageId(userId) : owner;
  const key = max ? maxCompanionKey(userId) : stateKey(owner);
  const active = start || await redis.exists(key);
  if (!active && action) return false;
  const tester = !max && await isReviewOwner({ telegramUserId: userId, telegramUsername: username ?? null, messenger: "telegram" });
  const epoch = await journalCacheId(channelOwner);
  const exchangeIndex = key + ":exchanges:" + epoch + ":" + userId;
  const latestReplyId = async (id: number, hadSticker: boolean) =>
    Number((hadSticker && await redis.hget<number>(exchangeIndex, "sticker:user:" + id)) || await redis.hget<number>(exchangeIndex, "sent:user:" + id));
  const receipt =
    key +
    ":reply:" +
    epoch +
    ":" +
    (max ? max.receiptId : action ? "callback:" + action.id : messageId);
  const cacheKey = "between:user:" + channelOwner + ":cache-id";
  const safetyKey = key + ":safety:" + epoch;
  const safetyReceipt = receipt + ":safety";
  const lease = crypto.randomUUID();
  const creditId = max ? `max:${userId}` as const : userId;
  const paid = () => companionPaid(owner, userId, username, max ? "max" : "telegram");
  const noAccess = async () => await creditBalance(redis, creditId) <= 0 && !await paid();
  const limitStatus = "Бесплатные ответы закончились.";
  // Suppress sales on a short follow-up without storing the crisis type
  // or arming another question.
  const handoffMarker = () => sealPrivateRecord(safetyKey, JSON.stringify({ final: true, messageId, until: Date.now() + 30 * 60_000 }));
  let consentStop = false;
  let safetyFollowUp = false;
  let intentDenied = false;
  let pendingSafety = false;
  let adultBoundary = false;
  if (start || action) {
    const pending = readPrivateJson<PreviousSafety>(safetyKey, await redis.get(safetyKey));
    pendingSafety = Boolean(pending?.pending && pending.until >= Date.now() && pending.pending !== "adult-content");
    adultBoundary = pending?.pending === "adult-content";
  }
  if (!start && !action) {
    const [rawSafety, rawReceipt] = await Promise.all([redis.get(safetyKey), redis.get(safetyReceipt)]);
    const priorSafety = readPrivateJson<(PreviousSafety | { final: true; until: number }) & { messageId: number; questionId?: number }>(safetyKey, rawSafety);
    type SafetyReceipt = { text?: string; sent: boolean; final?: boolean };
    const earlier = readPrivateJson<SafetyReceipt>(safetyReceipt, rawReceipt);
    if (earlier?.sent) return true;
    const previousSafety = priorSafety && priorSafety.messageId < messageId ? priorSafety : undefined;
    const afterHandoff = previousSafety && "final" in previousSafety && previousSafety.until >= Date.now();
    const activeSafety = previousSafety && "final" in previousSafety ? undefined : previousSafety?.questionId && input.replyTo &&
      (input.replyTo.author !== "assistant" || input.replyTo.messageId !== previousSafety.questionId) ? undefined : previousSafety;
    const boundary = assessCompanionSafety(text, activeSafety);
    // The local safety path can bypass the state transaction. Suppress return pings even then.
    if (boundary?.kind.startsWith("partner-") || boundary?.next?.unsafeContact) {
      try { await redis.set(key + ":no-ping", "1"); }
      catch { console.warn("return_suppression_failed"); }
    }
    if (input.safetyOnly && !boundary && !earlier?.text) return false;
    intentDenied = !boundary && (!input.replyTo || !!activeSafety?.questionId) && followsIntentDenial(activeSafety, text);
    adultBoundary = activeSafety?.pending === "adult-content";
    safetyFollowUp = Boolean(activeSafety && activeSafety.until >= Date.now() && !adultBoundary);
    consentStop = consentSupportContext(text, activeSafety);
    // The local route normally bypasses generation and its reservation. Check
    // access here too, before storing a sensitive follow-up or starting a chat.
    const left = earlier?.text || boundary || consentStop || safetyFollowUp || afterHandoff ? await creditBalance(redis, creditId) : undefined;
    const restricted = left !== undefined && left <= 1 && !await paid();
    const exhausted = restricted && left <= 0;
    const last = restricted && left === 1 && (earlier?.final || (boundary && boundary.kind !== "adult-content"));
    const boundaryReply = exhausted ? limitStatus : earlier?.text ?? (boundary && (last ? lastSafetyReply(boundary) : boundary.reply));
    if (boundaryReply) {
      // Independent from a long-running generation, its rate limit and the diary transaction.
      const safetyLock = safetyReceipt + ":lock";
      if (!(await redis.set(safetyLock, lease, { nx: true, ex: 45 }))) throw new Error("companion boundary busy");
      try {
        const latest = readPrivateJson<SafetyReceipt>(safetyReceipt, await redis.get(safetyReceipt));
        if (latest?.sent) return true;
        if (exhausted) {
          if (!await say(boundaryReply)) throw new Error("companion limit delivery failed");
          await redis.set(safetyReceipt, sealPrivateRecord(safetyReceipt, '{"sent":true}'), { ex: 172800 });
          return true;
        }
        const deliveredAnswer = last && !latest?.final && boundary ? lastSafetyReply(boundary) : latest?.text ?? boundaryReply;
        const committed = await redis.eval<string[], number>(
          `if redis.call('GET',KEYS[3])~=ARGV[1] or redis.call('GET',KEYS[4])~=ARGV[2] then return 0 end
           local last=tonumber(redis.call('GET',KEYS[5]) or '0')
           if ARGV[6]=='1' and tonumber(ARGV[5])>=last then
             if ARGV[3]=='' then redis.call('DEL',KEYS[1]) else redis.call('SET',KEYS[1],ARGV[3],'EX',1800) end
             redis.call('SET',KEYS[5],ARGV[5],'EX',1800)
           end
           redis.call('SET',KEYS[2],ARGV[4],'EX',172800); return 1`,
          [safetyKey, safetyReceipt, safetyLock, cacheKey, safetyKey + ":latest"],
          [lease, epoch, last ? handoffMarker() : boundary?.next ? sealPrivateRecord(safetyKey, JSON.stringify({ ...boundary.next, messageId })) : "",
            sealPrivateRecord(safetyReceipt, JSON.stringify({ text: deliveredAnswer, sent: false, final: last })), String(messageId),
            latest?.text && !last ? "0" : "1"],
        );
        if (committed !== 1) throw new Error("companion boundary receipt changed");
        if (!(await say(deliveredAnswer))) throw new Error("companion boundary delivery failed");
        // The safety path must not wait on a model lease or trigger an upsell.
        await redis.eval(
          `if redis.call('GET',KEYS[2])~=ARGV[1] or redis.call('GET',KEYS[3])~=ARGV[2] then return 0 end
           if ARGV[4]=='final-safety' then
             local available=tonumber(ARGV[5])+tonumber(redis.call('HGET',KEYS[4],'bonus') or 0)
             if available-tonumber(redis.call('HGET',KEYS[4],'used') or 0)==1 then redis.call('HINCRBY',KEYS[4],'used',1) end
           end
           return redis.call('SET',KEYS[1],ARGV[3],'EX',172800)`,
          [safetyReceipt, safetyLock, cacheKey, walletKey(creditId)],
          [lease, epoch, sealPrivateRecord(safetyReceipt, '{"sent":true}'), last ? "final-safety" : "", String(freeAnswers)],
        );
        if (boundary) console.info("companion_boundary", { kind: boundary.kind });
        return true;
      } finally {
        await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", [safetyLock], [lease]);
      }
    }
    if (previousSafety && typeof rawSafety === "string")
      await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", [safetyKey], [rawSafety]);
  }
  if (!active && !input.openIfMissing) return false;
  if (!(await redis.set(key + ":lock", lease, { nx: true, ex: 150 })))
    throw new Error("companion busy");
  let stopTyping: (() => void) | undefined;
  const startTyping = () => max ? max.startTyping() : startTelegramTyping(userId);
  const wallet = walletKey(creditId);
  const notifyCredits = (kind: "fifth" | "empty") => max ? max.notice(kind) : sendCreditInfo(redis, userId, kind, false, username);
  let metered = false;
  let reserved: Awaited<ReturnType<typeof reserveCredit>> = 0;
  let introductory = false;
  let handoff = false;
  let welcomeSticker = false;
  const sendWelcomeSticker = async () => {
    if (!max && !await sendCompanionSticker(userId, "here")) throw new Error("welcome sticker delivery failed");
    await redis.set(receipt, sealPrivateRecord(receipt, '{"sent":true}'), { ex: 172800 });
  };
  const noticeKey = receipt + ":credit-notice";
  const sendPendingNotice = async () => {
    const kind = await redis.get<string>(noticeKey);
    if (kind !== "fifth" && kind !== "empty") return;
    await notifyCredits(kind);
    await redis.del(noticeKey);
  };
  const sendLimitReached = async () => {
    if (reminderNotice && !await say(reminderNotice)) throw new Error("reminder notice delivery failed");
    await notifyCredits("empty");
    await redis.set(receipt, sealPrivateRecord(receipt, '{"sent":true}'), { ex: 172800 });
    return true;
  };
  let prepared = "", acknowledged = "";
  let diary: DiaryTurn | undefined;
  let canAskSafety = false;
  const deliver = async (answer: string, rows?: IntakeReply["rows"], closingSticker = false, nextQuestion?: string) => {
    stopTyping?.();
    stopTyping = undefined;
    metrics.stage = "send";
    const delivered = closingSticker
      ? max ? await say("🤍") : await sendCompanionSticker(userId, "here")
      : await say(companionDisplayText(answer), rows);
    if (!delivered) throw new Error("companion delivery failed");
    metrics.stage = "commit";
    // Queue only confirmed messages. A failed send keeps the source in pendingDelivery.
    let diaryAt = "";
    if (diary && acknowledged && !nextQuestion) {
      const confirmed = readPrivateJson<CompanionState>(key, acknowledged);
      if (confirmed?.recent.at(-1)?.messageId === messageId) {
        confirmed.diaryBatch = enqueueDiary(confirmed.diaryBatch, { owner, epoch, userId, max: !!max }, diary);
        acknowledged = sealPrivateRecord(key, JSON.stringify(confirmed));
        diaryAt = String(Date.now() + (confirmed.diaryBatch.turns.length >= 12 ? 0 : diaryPause));
      }
    }
    // Arm the ordinary writer's question in the delivery transaction only.
    // A concurrent emergency takes priority over an older generated reply.
    const safetyQuestion = canAskSafety && !closingSticker && acknowledged && deliveredSafetyQuestion(answer);
    const pending = handoff ? handoffMarker() : safetyQuestion
      ? sealPrivateRecord(safetyKey, JSON.stringify({ pending: safetyQuestion, messageId,
          questionId: typeof delivered === "number" ? delivered : undefined, until: Date.now() + 30 * 60_000 }))
      : "";
    const recorded = await redis.eval(
      `if redis.call('GET',KEYS[3])~=ARGV[3] or redis.call('EXISTS',KEYS[1])==0 then return 0 end
       if ARGV[6]~='0' and redis.call('GET',KEYS[5])~=ARGV[3] then return 0 end
       if ARGV[8]~='' and redis.call('GET',KEYS[7])~=ARGV[8] then return 0 end
       ${spendDeliveredCredit}
       if ARGV[8]~='' then redis.call('SET',KEYS[7],ARGV[9]) end
       if ARGV[12]~='' then redis.call('ZADD',KEYS[10],ARGV[12],KEYS[7]) end
        if ARGV[10]~='' and tonumber(ARGV[4])>tonumber(redis.call('GET',KEYS[9]) or '0') then
          redis.call('SET',KEYS[8],ARGV[10],'EX',1800)
          redis.call('SET',KEYS[9],ARGV[4],'EX',1800)
        end
       local raw=redis.call('HGET',KEYS[2],ARGV[1])
       if raw and ARGV[11]~='' then redis.call('HSET',KEYS[2],'mid:'..ARGV[11],ARGV[4]) end
       if raw and ARGV[2]~='' then
         redis.call('HSET',KEYS[2],'sent:'..ARGV[1],ARGV[2],'bot:'..ARGV[2],ARGV[4])
       end
       redis.call('SET',KEYS[1],ARGV[5],'EX',172800); return 1`,
      [receipt, exchangeIndex, key + ":lock", wallet, wallet + ":lock", noticeKey, key, safetyKey, safetyKey + ":latest", diaryDue],
      ["user:" + messageId, typeof delivered === "number" && !action ? String(delivered) : "", lease, String(messageId),
        sealPrivateRecord(receipt, JSON.stringify(nextQuestion
          ? { text: nextQuestion, sent: false, pendingReason: true }
          : { sent: true, ...(welcomeSticker && { welcomeSticker }) })), introductory ? "intro" : metered ? (handoff ? "handoff" : "1") : "0", String(freeAnswers), prepared, acknowledged, pending, String(max?.mid ?? ""), diaryAt],
    );
    if (recorded === 1 && !nextQuestion) {
      metrics.delivered(introductory, metered, reserved, action?.data === "ci:welcome:adult");
    }
    return recorded === 1;
  };
  try {
    const saved = readPrivateJson<IntakeReply & { sent: boolean; pendingReason?: boolean; retryUntil?: number; safetyInvitation?: boolean; staged?: boolean; metered?: boolean; lastCredit?: boolean; handoff?: boolean; introductory?: boolean; closingSticker?: boolean; handshake?: boolean; socialSticker?: SocialSticker; canAskSafety?: boolean }>(receipt, await redis.get(receipt));
    canAskSafety = Boolean(saved?.canAskSafety);
    handoff = Boolean(saved?.handoff);
    if (saved?.sent) {
      if (saved.welcomeSticker) await sendWelcomeSticker();
      await sendPendingNotice();
      return true;
    }
    if (!action && await redis.hexists(exchangeIndex, "forgot:" + messageId)) return true;
    // Only ordinary inbox messages may open a missing chat. Safety and replay
    // checks run first. Recheck under the lease in case /start just arrived.
    const boundaryId = !saved ? Number(await redis.get(safetyKey + ":latest")) || 0 : 0;
    if (!action && !start && boundaryId > messageId) return true;
    const opening = !active && !saved && !await redis.exists(key);
    if (opening && await noAccess()) return await sendLimitReached();
    let firstReminder: string | undefined;
    if (!saved && !action && !start && !consentStop && !safetyFollowUp && !asksMoodHistory(text)) {
      const parts = reminderParts(text);
      const command = parts?.command ?? text;
      const status = await saveCompanionReminder(redis, {
        text: command, owner, chat: userId, id: messageId, epoch, channel: max ? "max" : "telegram",
      });
      if (status !== undefined && !parts) {
        const intake = readPrivateJson<CompanionState>(key, await redis.get(key))?.intake;
        if (intake?.step === "reason" && !intake.paused && boundaryId <= (intake.resumedAfter ?? 0)) firstReminder = status;
      }
      if (status !== undefined && !parts && firstReminder === undefined) {
        const queued = await redis.eval(
          "if redis.call('GET',KEYS[2])~=ARGV[1] or redis.call('GET',KEYS[3])~=ARGV[2] then return 0 end return redis.call('SET',KEYS[1],ARGV[3],'EX',172800)",
          [receipt, key + ":lock", cacheKey], [lease, epoch, sealPrivateRecord(receipt, JSON.stringify({ text: status, sent: false }))],
        );
        if (!queued || !await deliver(status)) throw new Error("reminder delivery lease lost");
        return true;
      }
      if (parts && status !== undefined) {
        // Only the chat task goes to the author. Append the actual scheduling
        // result once, so the model cannot promise an unscheduled reminder.
        reminderNotice = status;
        text = parts.conversation;
      }
    }
    welcomeSticker = Boolean(saved?.welcomeSticker);
    if ((saved?.safetyInvitation || (saved?.staged && !saved.metered && !saved.introductory)) && await noAccess()) {
      if (!await say(limitStatus)) throw new Error("companion limit delivery failed");
      await redis.set(receipt, sealPrivateRecord(receipt, '{"sent":true}'), { ex: 172800 });
      return true;
    }
    if (saved?.staged) {
      prepared = await redis.get<string>(key) ?? "";
      const pending = readPrivateJson<CompanionState>(key, prepared);
      const delivered = pending && confirmDelivery(pending, messageId);
      const source = pending?.pendingDelivery?.diary;
      if (source && (source.owner !== owner || source.epoch !== epoch)) return true;
      diary = source?.turn;
      // A newer exchange or a deletion has superseded this unsent response.
      if (!delivered) return true;
      if (saved.metered && saved.lastCredit) trimCompanionHistory(delivered, true);
      acknowledged = sealPrivateRecord(key, JSON.stringify(delivered));
    }
    if ((saved?.metered || saved?.introductory) && !await paid()) {
      reserved = await reserveCredit(redis, creditId, lease, saved.introductory);
      introductory = reserved === "intro";
      metered = !introductory;
      if (!reserved) return await sendLimitReached();
      metrics.begin(reserved);
    }
    let answer = saved?.text;
    let sessionTip = saved?.sessionTip;
    let goalPrompt = false;
    if (saved?.pendingReason || sessionTip) {
      const raw = await redis.get<string>(key);
      const current = readPrivateJson<CompanionState>(key, raw);
      const intake = current?.intake;
      if (pendingSafety || (saved?.retryUntil && Date.now() >= saved.retryUntil) ||
          intake?.step !== "reason" || intake.paused || intake.reasonPromptId !== messageId) {
        await redis.set(receipt, sealPrivateRecord(receipt, '{"sent":true}'), { ex: 172800 });
        return true;
      }
      if (intake.goal && saved?.pendingReason && !sessionTip) {
        prepared = raw!;
        intake.goalPromptDelivered = true;
        acknowledged = sealPrivateRecord(key, JSON.stringify(current));
      }
    }
    let closingSticker = saved?.closingSticker ?? saved?.handshake ?? false;
    let rows = saved?.rows;
    let socialSticker = saved?.socialSticker;
    if (!answer) {
      const previous = readPrivateJson<CompanionState>(key, await redis.get(key));
      if (!previous && !start && !opening) return false;
      const state = previous ?? emptyCompanion();
      // A newer message can supersede an introduction before delivery.
      if (state.pendingDelivery?.introductory && state.intake?.step === "done") state.intake.step = "reason";
      state.pendingDelivery = undefined;
      state.episodeStyle ??= "default";
      state.noQuestions = false;
      const privateTurn = declinesDiaryMemory(text) || declinesDiaryMemory(input.text);
      if (privateTurn) {
        state.diaryPrivateAt = new Date().toISOString();
        const target = input.replyTo?.author === "assistant"
          ? Number(await redis.hget(exchangeIndex, "bot:" + input.replyTo.messageId)) || undefined
          : input.replyTo?.author === "user" ? (max
          ? Number(await redis.hget(exchangeIndex,"mid:"+input.replyTo.messageId)) || undefined
          : input.replyTo.messageId) : undefined;
        withdrawRecall(state, text, target, Boolean(input.replyTo));
        // A withdrawal must survive an exhausted trial, model error or failed delivery.
        if (previous && !await redis.eval<string[], number>(
          `-- diary:withdraw
           if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('GET',KEYS[2])~=ARGV[2] then return 0 end
           redis.call('SET',KEYS[3],ARGV[3])
           redis.call('DEL',KEYS[4],KEYS[5])
           return 1`,
          [key + ":lock", cacheKey, key, diarySearchKey(owner), diaryGeminiSearchKey(owner)],
          [lease, epoch, sealPrivateRecord(key, JSON.stringify(state))],
        )) throw new Error("withdrawal scope changed");
      }
      const beforeDelivery = { reflections: state.reflections, followUp: state.followUp };
      const previousPersonalMemory = state.personalMemory;
      const edit = !start && !opening && !privateTurn && !consentStop && !safetyFollowUp &&
        !pendingSafety && (!state.intake || state.intake.step === "done") && testerEdit(text, action?.data);
      if (!edit) rememberAddress(state, action || start || opening ? "" : text);
      const source = max && input.replyTo?.author === "user"
        ? { ...input.replyTo, messageId: Number(await redis.hget(exchangeIndex, "mid:" + input.replyTo.messageId)) || 0 }
        : input.replyTo;
      const target = source && !(await redis.hexists(exchangeIndex, "forgot:" + source.messageId))
        ? source : undefined;
      const turn = target
        ? state.recent.findLast(t => target.author === "user"
          ? t.messageId === target.messageId
          : Boolean(target.text) && t.reply === target.text?.slice(0, 900))
        : state.recent.at(-1);
      // Telegram omits the transcript when someone replies to a voice message.
      const replyTo = target?.author === "user" && !target.text && turn
        ? { ...target, text: turn.user } : target;
      const focus = replyTo?.quote ?? replyTo?.text;
      const priorUserText = replyTo?.author === "user" ? focus : turn?.user;
      const priorReply = replyTo?.author === "assistant" ? focus : turn?.reply;
      const retry = retryContext(text, replyTo, turn);
      const storeKey = journalStoreKey(owner);
      const snapshot = async () => {
        const { stamp, original: raw } = await readUserStoreSnapshot(redis, storeKey);
        const store = raw ? normalizeStore(raw) : emptyStore();
        if (!store) throw new Error("invalid journal");
        return { stamp, store, original: raw || store };
      };
      // Both reads are scoped to this owner under the existing lease.
      // A write conflict below still requires a fresh snapshot.
      // Anchor the turn to the timezone read as before, even on a slow journal read.
      const readClock = async () => ({ timeZone: await getUserTimezone(owner), now: new Date() });
      const [{ timeZone, now }, modelSnapshot] = await Promise.all([readClock(), snapshot()]);
      const date = todayInTimeZone(timeZone, now);
      const at = now.toISOString();
      const conversationNotes = recentCompanionNotes(state, at);
      let current = modelSnapshot;
      let notes: ReturnType<typeof readCompanionReply>["notes"] = [];
      let progressAnswer: ReturnType<typeof readCompanionReply>["progressAnswer"];
      let topicMerge: ReturnType<typeof readCompanionReply>["merge"];
      let proposedFollowUp: { text: string; lastAsked: string | null } | undefined;
      if (((pendingSafety && start) || (opening && (safetyFollowUp || consentStop))) && !state.intake && !state.recent.length)
        state.intake = { version: 2, step: "welcome" };
      const unfinished = state.intake && state.intake.step !== "done";
      // Only a live safety follow-up may take priority over a profile answer.
      // The ordering watermark alone is not evidence of an emergency.
      const interrupted = unfinished && !start && !action && !adultBoundary && boundaryId > (state.intake?.resumedAfter ?? 0);
      const urgent = !action && Boolean(assessCompanionSafety(text) || (unfinished && safetyFollowUp));
      const resumeSupport = interrupted && /(?:побудь со мной|поддержи меня|мне (?:очень )?(?:тяжело|страшно|плохо))/iu.test(text);
      if (state.intake && (interrupted || adultBoundary)) state.intake.resumedAfter = boundaryId;
      // The final answer is already the first conversational turn.
      const firstRequest = state.intake?.step === "reason" && !start && !action && !edit && !urgent && !interrupted;
      if (!start && !opening && !action && !edit && !privateTurn && !state.intake?.paused && text.trim()) {
        if (state.intake?.step === "done") metrics.mark("continued");
        else if (["welcome","methods","privacy"].includes(state.intake?.step ?? "")) metrics.mark("earlyText");
      }
      const selectedGoal = firstRequest && !privateTurn && isGoal(state.intake?.goal)
        ? { choice: goals[state.intake.goal], ...(state.intake.goalPromptDelivered && { botQuestion: prompts[state.intake.goal] }) } : undefined;
      const firstReply = firstRequest ? advanceCompanionIntake(state, { text, messageId }) : undefined;
      if (firstReply === null) metrics.mark("request");
      let fromIntake = firstReply === null && !consentStop && !safetyFollowUp;
      const collectTopics = fromIntake && !privateTurn && (state.intake?.adultConfirmed || (state.intake?.age ?? 0) >= 18);
      let plannedTopics: unknown;
      let intakeMark: IntakeMark | undefined = firstReply === null ? (firstReminder ? "act" : "unknown") : undefined;
      const fillingProfile = state.intake && state.intake.step !== "done";
      const personalTurn = !opening && !fillingProfile && !urgent && !edit && !action && !start && !retry;
      const memoryQuery = personalTurn ? personalMemoryReply(state.personalMemory, state.name, text) : undefined;
      const awaitingMoodDate = Date.parse(state.moodHistoryPendingAt ?? "") > now.getTime() - 10 * 60_000;
      const moodAnswer = personalTurn && state.intake?.step === "done"
        ? moodHistoryReply(current.store, text, date, timeZone, awaitingMoodDate) : undefined;
      if (personalTurn) {
        if (moodAnswer?.awaitingDate) state.moodHistoryPendingAt = at;
        else delete state.moodHistoryPendingAt;
      }
      const personalRuleQuestion = state.personalRuleQuestion;
      const clarifiedRule = personalTurn && personalRuleQuestion ? clarifiedPersonalRule(personalRuleQuestion, text, at) : undefined;
      const explicitRule = (personalTurn ? explicitPersonalRule(text, replyTo) : undefined) ?? clarifiedRule;
      const newName = personalTurn || (state.intake?.step === "name" && !start && !action) ? requestedName(text) : undefined;
      const personalFact = personalTurn ? explicitPersonalMemory(text) : "";
      const apiKey = normalizeAitunnelKey(process.env.AITUNNEL_API_KEY);
      const base = (process.env.AITUNNEL_BASE_URL?.trim() || "https://api.aitunnel.ru/v1").replace(/\/+$/, "");
      let intakeReply: IntakeReply | null;
      if (personalTurn && personalRuleQuestion && !memoryQuery) delete state.personalRuleQuestion;
      const lastTurn = state.recent.at(-1);
      if (personalTurn && (lastTurn?.offeredConversationChoice || lastTurn?.stoppedExploring) && lastTurn.messageId && lastTurn.messageId === state.lastExchangeId && declinesConversationOffer(text)) {
        const sentId = Number(await redis.hget<number>(exchangeIndex, "sent:user:" + lastTurn.messageId));
        closingSticker = sentId > 0 && (input.replyTo
          ? input.replyTo.author === "assistant" && input.replyTo.messageId === sentId
          : messageId === (max ? lastTurn.messageId : sentId) + 1);
      }
      if (pendingSafety && (unfinished || !state.intake || input.restartIntake)) {
        intakeReply = { text: await noAccess() ? limitStatus :
          "К знакомству можно вернуться позже. Если тебе безопасно писать, можешь ответить на моё предыдущее сообщение." };
      } else if (state.intake && interrupted && !urgent && !resumeSupport && !consentStop) {
        state.intake.paused = true;
        intakeReply = { text: "Я приостановила знакомство. Когда захочешь к нему вернуться, нажми /start." };
      } else if (firstReminder !== undefined) {
        intakeReply = { text: firstReminder };
      } else if (closingSticker) {
        state.episodeStyle = "default";
        intakeReply = { text: max ? "🤍" : closingStickerDescription };
        appendCompanionTurn(state, { user: text, reply: intakeReply.text, sticker: max ? undefined : "here", messageId, at, searchable: false }, false);
      } else if (edit) {
        if (edit.kind === "propose" && await noAccess()) return await sendLimitReached();
        const instructions = state.testerInstructions ??= { rules: [], nextId: 1 };
        try {
          intakeReply = await applyTesterEdit(instructions, edit, messageId, async (feedback, oldRule) => {
            if (!(await takeBriefAttempt(owner, date, 120, "companion"))) throw new Error("daily limit");
            stopTyping ??= startTyping();
            return proposeTesterRule(apiKey, base, {
              feedback, oldRule, userMessage: replyTo?.author === "user" ? replyTo.text : turn?.user,
              reply: replyTo?.author === "assistant" ? replyTo.text : turn?.reply, selectedQuote: replyTo?.quote,
            });
          });
        } catch {
          intakeReply = { text: "Не удалось подготовить правило. Попробуй отправить правку чуть позже." };
        }
      } else if (explicitRule) {
        const update = explicitRule.update;
        if (update) {
          state.personalMemory = applyPersonalUpdates(state.personalMemory ?? [], [update], messageId,
            explicitRule === clarifiedRule ? personalRuleQuestion?.messageId : undefined);
        }
        if (explicitRule.clarify) state.personalRuleQuestion = { wordKind: explicitRule.clarify, messageId, at };
        intakeReply = { text: update && !update.remove && state.personalMemory === previousPersonalMemory
          ? "В настройках общения уже достигнут лимит. Можно убрать одно правило, чтобы добавить новое."
          : explicitRule.reply };
      } else if (memoryQuery) {
        intakeReply = { text: memoryQuery };
      } else if (moodAnswer) {
        intakeReply = { text: moodAnswer.text };
      } else if (newName && state.intake?.step === "done") {
        state.name = newName;
        state.nameMessageId = messageId;
        intakeReply = { text: "Хорошо, буду обращаться к тебе так." };
      } else {
        const takingName = state.intake?.step === "name" && !start && !action;
        intakeReply = urgent || consentStop || resumeSupport ? null : firstReply !== undefined ? firstReply : advanceCompanionIntake(state, {
          messageId, text: takingName && newName ? newName : text, start: start || opening, restartIntake: input.restartIntake, action: action?.data,
          max: Boolean(max),
        });
        if (intakeReply?.mark) intakeMark = intakeReply.mark;
        if ((start || (opening && !safetyFollowUp)) && state.intake && boundaryId) state.intake.resumedAfter = boundaryId;
      }
      const savePreviousMessage =
        !intakeReply &&
        /^(?:запиши|сохрани|запомни) (?:это|мо[её] последнее сообщение)[.!]?$/iu.test(
          text.trim(),
        );
      const saveFromReply = savePreviousMessage && (max ? input.replyTo : replyTo && / это[.!]?$/iu.test(text.trim()));
      const saveSource = saveFromReply
        ? (replyTo?.author === "user" && (!max || turn) ? focus : undefined)
        : state.recent.at(-1)?.user;
      if (savePreviousMessage && !saveSource && !urgent && !consentStop)
        intakeReply = { text: "Что именно сохранить в дневнике?" };
      if (intakeReply) {
        if (!intakeReply.text) return true;
        answer = intakeReply.text;
        sessionTip = intakeReply.sessionTip;
        welcomeSticker = !max && Boolean(intakeReply.welcomeSticker);
        rows = intakeReply.rows;
      } else {
        if (!urgent && !consentStop && !await paid()) {
          reserved = await reserveCredit(redis, creditId, lease, firstReply === null);
          if (!reserved) return await sendLimitReached();
        }
        const remaining = typeof reserved === "number" && reserved > 0 ? reserved : undefined;
        const finalAnswer = remaining === 1;
        if (reserved) metrics.begin(reserved);
        const allowed = await takeBriefAttempt(owner, date, 120, "companion");
        try {
          if (!allowed) throw new Error("daily limit");
          stopTyping ??= startTyping();
          const askedKey = key + ":asked";
          const asked = readCompanionAsked((await readPrivateTextSnapshot(redis, askedKey)).text);
          const productFeedback = personalTurn && companionProductFeedback(text);
          const diaryText = retry?.original ?? text;
          const currentTurns = currentConversationTurns(finalAnswer && !replyTo && !retry
            ? sinceTrialBoundary(state.recent) : state.recent, replyTo ? turn?.messageId : undefined);
          const recallSubject = urgent ? undefined : diaryRecallSubject(diaryText);
          const pause = !replyTo && conversationPauseMinutes(turn?.at, at);
          const progressQuestions = urgent || pause || retry || recallSubject || savePreviousMessage || action || productFeedback ? [] : companionProgressQuestions(
            current.store,
            currentTurns,
            replyTo?.author === "user" ? undefined : {
              messageId, text, turn, reply: replyTo?.text ?? turn?.reply ?? "", quote: replyTo?.quote,
            },
          );
          const eligibleForReflection = personalTurn && !recallSubject && !savePreviousMessage && !explicitNote(text) && !personalFact && !productFeedback;
          const reflectionThreads = eligibleForReflection ? reconcileReflectionTopics(state.reflections, current.store) : undefined;
          const afterPrivate = Boolean(state.diaryPrivateAt);
          const privateAside = afterPrivate && Date.parse(at) - Date.parse(state.diaryPrivateAt!) < diaryPause &&
            !switchRequest.test(text) && !/(?:^|[.!?]\s+)(?:кстати|а ещё|а еще|теперь о другом)[, ]/iu.test(text);
          const useDiary = !privateTurn && !privateAside && !declinesDiaryMemory(diaryText) &&
            !urgent && !consentStop && !safetyFollowUp && (eligibleForReflection || Boolean(recallSubject));
          const searchable = useDiary ? searchableCompanionTurns(state) : [];
          const diaryTurn = replyTo
            ? { ...turn, user: focus ?? "", reply: replyTo.author === "assistant" ? focus ?? "" : turn?.reply ?? "" }
            : turn;
          const subject = [turn?.user, replyTo?.text].some(value => value && declinesDiaryMemory(value))
            ? undefined
            : [diaryTurn?.user, diaryTurn?.tags?.confirmed?.tag].filter(Boolean).join(" ");
          const query = useDiary && !(pause && unqualifiedMood(diaryText) && !recallSubject)
            ? semanticDiaryQuery(recallSubject ?? diaryText, recallSubject || pause ? undefined : subject, true) : undefined;
          // Local retrieval is available to every account. External encoding remains opt-in.
          const allowGemini = tester && !recallSubject && !urgent;
          const journalContext = labelLegacyCompanionFragments(current.store, state);
          const encodeLocal = turnQueryEncoder();
          const semantic = query
            ? await searchCompanionDiary(owner, journalContext, reflectionThreads ?? [], query, searchable, allowGemini, encodeLocal).catch(() => {
                console.info("companion_diary_search_unavailable");
                return undefined;
              })
            : undefined;
          if (query) after(async () => {
            try { await refreshDiarySearch(owner, 1, allowGemini, key); }
            catch { console.info("companion_diary_index_refresh_unavailable"); }
          });
          const context = companionContext(
            journalContext,
            diaryText,
            diaryTurn,
            conversationNotes,
            turn ? currentTurns.slice(0, Math.max(0, currentTurns.indexOf(turn))) : [],
            semantic,
            useDiary,
          );
          let linkedMessageId: number | undefined;
          let referenceExchangeId = replyTo?.author === "user" ? replyTo.messageId : undefined;
          if (reflectionThreads?.length && replyTo?.author === "assistant") {
            const mapped = Number(await redis.hget<number>(exchangeIndex, "bot:" + replyTo.messageId));
            referenceExchangeId = mapped || undefined;
            linkedMessageId = reflectionReplyAnchor(reflectionThreads, mapped, replyTo.quote);
          } else if (reflectionThreads?.length && !replyTo && !pause) {
            const previousExchangeId = state.lastExchangeId ?? turn?.messageId;
            const anchor = previousExchangeId && (reflectionReplyAnchor(reflectionThreads, previousExchangeId) ??
              (previousExchangeId === turn?.messageId ? evaluationResumeAnchor(reflectionThreads, state.recent, text) : undefined));
            if (anchor) {
              const previousBotId = await latestReplyId(previousExchangeId, Boolean(turn?.sticker));
              // Other bot commands and scheduled messages don't enter companion history.
              if (previousBotId > 0 && messageId === (max ? previousExchangeId : previousBotId) + 1) linkedMessageId = anchor;
            }
          }
          const reflection = eligibleForReflection
            ? reflectionContext(reflectionThreads, text, linkedMessageId, context.discussionTopicId, semantic?.reflectionIds)
            : undefined;
          const recentIds = new Set(state.recent.map(item => item.messageId));
          const recalled = semantic?.exchanges?.filter(item => item.confirmed || !recentIds.has(item.messageId)) ?? [];
          const currentMemory = personalMemoryContext(state.personalMemory, text, pause ? undefined : priorUserText,
            reflection?.linkedId ? reflectionThreads?.find(thread => thread.id === reflection.linkedId)?.topicId : undefined);
          const exercise = requestedExercise(text);
          const factualRecall = recallSubject ? (() => {
            const subjectTerms = [...diaryTerms(recallSubject)];
            const semanticTurnIds = new Set(semantic?.exchanges?.map(exchange => exchange.messageId));
            const sources = [
              ...context.notes.map(note => ({ evidence: { text: note.text, date: note.date }, matched: semantic?.entries.has(note.id) })),
              ...searchable.filter(turn => !turn.rehearsal && !diaryRecallSubject(turn.user))
                .sort((a, b) => (b.messageId ?? 0) - (a.messageId ?? 0))
                .slice(0, 100).map(turn => ({ evidence: { text: turn.user, mentionedAt: turn.at },
                  matched: turn.messageId !== undefined && semanticTurnIds.has(turn.messageId) })),
            ].filter(({ evidence, matched }) => {
              const terms = diaryTerms(evidence.text);
              return !conflictsWithDiarySubject(recallSubject, evidence.text) &&
                (matched || subjectTerms.every(term => terms.has(term)));
            }).map(({ evidence }) => evidence);
            return { subject: recallSubject, sources: [...new Map(sources.map(source => [source.text, source])).values()].slice(0, 10) };
          })() : personalTurn && !consentStop && !replyTo && !exercise && !declinesDiaryMemory(text)
            ? recalledPersonalExperience(text, currentMemory) : undefined;
          let confirmed: { tag: string; exchangeId: number } | undefined;
          if (useDiary && confirmsOneHypothesis(text)) {
            const quoted = replyTo?.author === "assistant"
              ? Number(await redis.hget<number>(exchangeIndex, "bot:" + replyTo.messageId)) : undefined;
            const source = quoted ? searchable.find(item => item.messageId === quoted)
              : !replyTo && state.lastExchangeId === turn?.messageId ? turn : undefined;
            const hypothesis = source?.tags?.hypothesis;
            if (source?.messageId && hypothesis) {
              const sent = quoted ? 0 : await latestReplyId(source.messageId, Boolean(source.sticker));
              const isDirect = quoted ? !replyTo?.quote || replyTo.quote.includes(hypothesis.quote) ||
                hypothesis.quote.includes(replyTo.quote)
                : sent > 0 && (max ? source.messageId : sent) + 1 === messageId;
              if (isDirect) confirmed = { tag: hypothesis.tag, exchangeId: source.messageId };
            }
          }
          const planningStarted = performance.now();
          const cardPlan = reflection && !factualRecall && !consentStop && !progressQuestions.length && (!replyTo || (referenceExchangeId && focus && !declinesDiaryMemory(priorUserText ?? "") && !retry)) && !(state.safety && state.safety.until > now.getTime()) && !declinesDiaryMemory(text)
            ? await planCardWork({ text, messageId, at, fromIntake, selectedGoal, episodeStyle: state.episodeStyle, topicId: context.discussionTopicId, recent: currentTurns,
                trial: Boolean(remaining && !pause && !replyTo && !retry && !productFeedback && !savePreviousMessage),
                ...(finalAnswer && !pause && !replyTo && !retry && !exercise && !reflection.linkedId &&
                  !productFeedback && !savePreviousMessage && { trialHistory: trialSources(state.recent) }),
                experienceKeys: currentMemory?.facts.filter(fact => fact.kind === "episode" || fact.kind === "coping").map(fact => fact.key),
                reference: replyTo && referenceExchangeId && focus ? { messageId: referenceExchangeId, author: replyTo.author, text: focus.slice(0, 450) } : undefined,
                threads: reflectionThreads, relatedIds: semantic?.reflectionIds, linkedFlow: reflection.linkedId, guidedMethod: exercise ?? reflection.threads.find(t => t.id === reflection.linkedId)?.flowId }, { apiKey, base, model: companionModelId, encodeLocal,
                  onRequestTopics: collectTopics ? value => { plannedTopics = value; } : undefined })
            : undefined;
          const continuity = cardPlan?.continuity ?? (pause && eligibleForReflection && !replyTo && !consentStop &&
            !exercise && !assessCompanionSafety(text) && !(state.safety && state.safety.until > now.getTime()) ? "unclear" : undefined);
          const newEpisode = continuity === "new";
          const detached = continuity === "unclear" || continuity === "new";
          const linked = reflection?.threads.find(t => t.id === (reflection.acceptedId ?? reflection.linkedId));
          const activeThought = !detached && linked?.flowId === "flow-thought-record" && linked.status === "active" ? linked : undefined;
          const plannedThought = cardPlan?.thoughtQuote && (activeThought || exercise === "flow-thought-record")
            ? reachableThoughtStep(cardPlan.thoughtStep, activeThought?.step) : undefined;
          const intentPlan = eligibleForReflection && !factualRecall && !consentStop && !progressQuestions.length &&
            !urgent && !assessCompanionSafety(text) && !(state.safety && state.safety.until > now.getTime()) &&
            !cardPlan?.medicationDecisionQuote && !cardPlan?.routineHealth ? planConversationTurn({ plan: cardPlan, previousReply: detached ? undefined : priorReply,
              text, style: state.episodeStyle, intent: cardPlan?.authorIntent, fromIntake,
              priorDraft: Boolean(turn?.authorTask) && (!detached || Boolean(target)),
              newEpisode, previousThoughtStep: !detached && linked?.flowId === "flow-thought-record" ? linked.step : undefined,
              thoughtStep: plannedThought, exercise,
              continuingThought: !detached && linked?.flowId === "flow-thought-record", stopping: reflection?.stopping,
            }) : undefined;
          const authorTurn = bindFrame(intentPlan, text, currentTurns, detached, exercise);
          if (firstRequest && authorTurn?.need) intakeMark = authorTurn.need;
          if (authorTurn?.step === "explore" && plannedThought) authorTurn.thoughtFacts = cardPlan?.thoughtFacts;
          const rehearsal = authorTurn?.frame === "role" || authorTurn?.frame === "debrief";
          // A copy-ready message or a line in character is not spoken by Between.
          if (authorTurn?.frame === "role" || authorTurn?.step === "draft" || asksForShortDraft(text)) fromIntake = false;
          const conversational = rehearsal || authorTurn?.step === "listen" || authorTurn?.step === "draft" || authorTurn?.step === "review_draft";
          if (conversational && cardPlan) {
            cardPlan.cues = cardPlan.cues.filter(cue => ["pause", "pause_case", "dismiss"].includes(cue.action));
            cardPlan.changes = cardPlan.changes.filter(change => change.status === "paused" || change.status === "declined");
          }
          const readContext = detached ? { ...context, discussionTopicId: undefined, topics: [], notes: [] } : context;
          const sleepHistory = eligibleForReflection && !urgent && !consentStop && !replyTo && !progressQuestions.length && !exercise
            ? sleepHistoryForFatigue(journalContext, text, date, useDiary ? searchable : searchableCompanionTurns({ recent: currentTurns }),
                !detached && cardPlan?.cues.some(c => c.card === "fatigue-recent-load" && ["start", "step", "use", "resume"].includes(c.action)))
            : undefined;
          const writingStarted = performance.now();
          const draft = await askCompanion({
            fromIntake,
            remaining: reserved === "intro" ? freeAnswers : remaining,
            trialTopics: cardPlan?.openTopics,
            trialReturn: cardPlan?.trialReturn,
            trialFocus: cardPlan?.trialFocus,
            conversationModel: companionConversationModel,
            apiKey,
            base,
            context: {
              authorTurn,
              appraisal: cardPlan?.appraisal,
              dilemma: cardPlan?.dilemma,
              opening: cardPlan?.opening,
              ...(cardPlan?.authorIntent === "clarification" && { clarifiesFacts: true, disputedClaim: cardPlan.disputedClaim }),
              preferences: {
                name: state.name,
                address: state.address,
                gender: state.gender,
                ...(selectedGoal && { initialGoal: selectedGoal }),
                age: state.intake?.age,
                about: state.intake?.about,
              },
              personalMemory: detached ? personalMemoryContext(state.personalMemory, text) : currentMemory,
              ...(state.intake?.topic && {
                introduction: {
                  topic: state.intake.topic,
                  rating: state.intake.rating,
                },
              }),
              diary: readContext,
              ...(factualRecall && { factualRecall }),
              ...(consentStop && { consentStop }),
              ...(recalled.length && { recalledExchanges: recalled }),
              recentWeek: urgent ? undefined : companionWeek(journalContext, date),
              sleepHistory,
              moodHistory: urgent ? undefined : companionMoodHistory(journalContext, date, timeZone),
              recentMoodCheckin: recentMoodCheckin(current.store, state, at),
              recent: newEpisode ? [] : currentTurns,
              ...(intentDenied && !newEpisode && !retry && !privateTurn && { priorIntentDenied: true }),
              receivedAt: at, continuity, intakeGap: cardPlan?.intakeGap, concernAfterAnswer: cardPlan?.concernAfterAnswer,
              ...(savePreviousMessage && { savePreviousMessage: true, saveSource }),
              lastScheduledQuestion: asked?.sent,
              ...(progressQuestions.length && { progressQuestions }),
              ...(!detached && !conversational && reflection && { reflection }),
              ...(cardPlan && { cardWork: cardPlan.cues, complexOpening: cardPlan.complexOpening }),
              medicationDecisionQuote: cardPlan?.medicationDecisionQuote, plannedPrescriptionChange: cardPlan?.plannedPrescriptionChange,
              routineHealth: cardPlan?.routineHealth,
              ...(cardPlan?.currentConcerns && { currentConcerns: cardPlan.currentConcerns }),
              ...(authorTurn?.moment && { sharedMoment: authorTurn.moment }),
              ...((authorTurn?.moment || (finalAnswer && authorTurn?.need === "connect")) &&
                cardPlan?.contrast && { contrast: cardPlan.contrast }),
              ...(authorTurn?.moment === "mixed" && cardPlan?.mixedFocus && { mixedFocus: cardPlan.mixedFocus }),
              ...(cardPlan?.answeredGoal && { answeredGoal: cardPlan.answeredGoal }),
              ...(cardPlan?.replyFocus && { replyFocus: cardPlan.replyFocus }),
              ...(cardPlan?.capacityFocus && { capacityFocus: cardPlan.capacityFocus }),
              ...(cardPlan?.lowEffortOpening && { lowEffortOpening: true }),
              ...(cardPlan?.proposal && { proposal: cardPlan.proposal }),
              ...(cardPlan?.decidedSuggestion && { decidedSuggestion: true }),
              ...(cardPlan?.departureQuote && { departureQuote: cardPlan.departureQuote }),
              ...(authorTurn?.need !== "steady" && cardPlan?.activityBarrierQuote && { activityBarrierQuote: cardPlan.activityBarrierQuote }),
              ...(cardPlan?.excludedCards && { excludedCards: cardPlan.excludedCards }),
            },
            message: text,
            recordRecall: useDiary,
            gender: state.gender,
            testerRules: state.testerInstructions?.rules.map(rule => rule.text),
            replyTo,
            retry,
            previousReply: newEpisode || (finalAnswer && !currentTurns.length && !replyTo) ? undefined : priorReply,
            previousMessage: newEpisode || (finalAnswer && !currentTurns.length && !replyTo) ? undefined : priorUserText,
            knowledgeBaseId:
              process.env.COMPANION_KNOWLEDGE_BASE_ID ??
              (process.env.VERCEL_ENV === "production"
                ? "kb_between-priemy-obscheniya-sjsakm"
                : undefined),
            urgent,
            read: (raw, cards, searchStatus, replyOnly, interventionRemoved = false) => {
              const parsed = readCompanionReply(
                raw,
                text,
                readContext,
                savePreviousMessage ? (saveSource ?? "") : undefined,
                progressQuestions,
                state.personalMemory,
              );
              return { ...parsed, interventionRemoved, footer: practiceFooter(parsed.usedCards, cards, searchStatus, parsed.noCardReason, replyOnly) };
            },
          });
          const proofreadingStarted = performance.now();
          const result = finalAnswer || urgent || authorTurn?.step || authorTurn?.selfDirected || cardPlan?.decidedSuggestion || cardPlan?.repairedMisunderstanding ? draft : await proofreadCompanionReply(draft, {
            apiKey, base, noQuestions: authorTurn?.noQuestions, defectsOnly: true, isDraft: authorTurn?.step === "draft" || asksForShortDraft(text), hasSleepHistory: Boolean(sleepHistory), routineHealth: cardPlan?.routineHealth,
            currentUtterance: eligibleForReflection && !replyTo && !retry && !consentStop && !exercise &&
              !reflection?.linkedId && !draft.reflectionUpdate && !draft.progressAnswer && !progressQuestions.length &&
              !state.safety && !assessCompanionSafety(text) ? text : undefined,
            previousUtterances: detached ? [] : currentTurns.slice(-2).map(turn => turn.user),
            previousReply: detached ? undefined : priorReply, cardWork: cardPlan?.cues,
            voice: { address: state.address, gender: state.gender, rules: [
              ...(state.personalMemory ?? []).filter(item => item.kind === "rule").map(item => item.text),
              ...(state.testerInstructions?.rules ?? []).map(rule => rule.text),
            ] },
            protectedSources: [text, ...(detached ? [] : currentTurns.map(turn => turn.user)),
              ...(replyTo?.author === "user" ? [replyTo.text ?? "", replyTo.quote ?? ""] : []),
              ...context.notes.map(note => note.text)],
          });
          console.info("companion_turn_timing", {
            planningMs: Math.round(writingStarted - planningStarted),
            writingMs: Math.round(proofreadingStarted - writingStarted),
            proofreadingMs: Math.round(performance.now() - proofreadingStarted),
          });
          let removed = result.interventionRemoved || lostReplyContent(draft.reply, result.reply);
          if (removed) {
            result.usedCards = [];
            result.footer = practiceFooter([], [], "skipped", "support");
          }
          result.reply = cleanReaction(result.reply);
          if (!urgent && !replyTo && !factualRecall && authorTurn?.step !== "draft" && !asksForShortDraft(text) &&
              !/эмодзи|смайл|эмотикон/iu.test(text)) {
            if (!retry && !productFeedback && !state.safety) result.reply = spaceReplySigh(result.reply, state.recent, text);
            result.reply = spaceReplyEmoji(result.reply, state.recent);
          }
          if (authorTurn) {
            state.episodeStyle = authorTurn.episodeStyle;
            state.noQuestions = authorTurn.noQuestions;
          }
          canAskSafety = !rehearsal && authorTurn?.step !== "draft" && authorTurn?.step !== "review_draft" && !asksForShortDraft(text);
          const lastQuestion = finalAnswer && canAskSafety && deliveredSafetyQuestion(result.reply);
          handoff = Boolean(lastQuestion);
          if (lastQuestion) {
            result.reply = safetyHandoff(lastQuestion, result.reply);
            removed = true;
            result.recallTags = undefined;
            result.socialSticker = undefined;
            result.usedCards = [];
          }
          answer = result.reply;
          notes = rehearsal || retry || productFeedback || factualRecall ? [] : result.notes.map(note => {
            if (note.kind !== "progress") return note;
            const question = saidProgressQuestion(result.reply, note.question);
            return question ? { ...note, question } : note;
          });
          progressAnswer = factualRecall ? undefined : result.progressAnswer;
          if (progressAnswer && !explicitNote(text)) {
            const evidence = progressAnswer.evidence.filter(item => item.messageId === messageId);
            notes = notes.filter(note => !evidence.some(item => item.quote.includes(note.quote) || note.quote.includes(item.quote)));
          }
          if (!rehearsal && !retry && !urgent && !savePreviousMessage && !productFeedback && !factualRecall) topicMerge = result.merge;
          if (!privateTurn && !privateAside && !rehearsal && !retry && !urgent && !action && !productFeedback && !factualRecall) {
            const witnessed = readPersonalUpdates([cardPlan?.experience], text, state.personalMemory)
              .filter(item => item.kind === "episode" || item.kind === "coping");
            const updates = witnessed.length
              ? [...result.personalUpdates.filter(item => item.kind !== "episode" && item.kind !== "coping"), ...witnessed]
              : result.personalUpdates;
            if (cardPlan) {
              const experiences = updates.filter(item => !item.remove && (item.kind === "episode" || item.kind === "coping"));
              if (experiences.length === 1) linkCardTrial(cardPlan, experiences[0].text);
            }
            if (updates.length) state.personalMemory = applyPersonalUpdates(state.personalMemory, updates, messageId, undefined,
              { date, topicId: result.topicId, priorMessageId: detached || pause ? undefined : turn?.messageId });
            if (!explicitNote(text)) notes = notes.filter(note => !updates.some(update =>
              update.kind !== "episode" && update.kind !== "coping" && update.text.includes(note.quote)));
          }
          if (!rehearsal && !state.gender && result.gender) state.gender = result.gender;
          // Save the grounded step the author received. Preserve explicit pauses and finishes.
          const writerAction = result.reflectionUpdate && typeof result.reflectionUpdate === "object" &&
            "action" in result.reflectionUpdate ? result.reflectionUpdate.action : undefined;
          const thoughtUpdate = authorTurn?.step === "explore" && plannedThought && cardPlan?.thoughtQuote &&
            writerAction !== "pause" && writerAction !== "finish"
            ? { ...(activeThought ? { action: "step", id: activeThought.id } : { action: "begin", flowId: exercise }),
                step: plannedThought, quote: cardPlan.thoughtQuote } : undefined;
          const reflectionTurn = !detached && reflection && authorTurn?.step !== "review_draft" && (!conversational || reflection.stopping || authorTurn?.noQuestions || cardPlan?.changes.length || cardPlan?.ending === "stop" || cardPlan?.ending === "settled")
            ? applyReflectionTurn(reflectionThreads?.filter(t => !t.caseId), conversational || removed ? undefined : thoughtUpdate ?? result.reflectionUpdate, {
                interventionRemoved: removed,
                text, reply: result.reply, messageId, at, linkedMessageId, stopExploring: cardPlan?.authorIntent === "stop_exploring", previousUser: priorUserText,
                topicEnding: cardTopicEnding(cardPlan, result.topicEnding), previouslyOffered: turn?.offeredConversationChoice,
                sharingMoment: Boolean(cardPlan?.sharedMoment || cardPlan?.cues.some(c => c.action === "use" && c.card === "voice-playful-image") ||
                  (cardPlan?.ordinaryOutcome && cardPlan.ending === "settled" &&
                    !cardPlan.cues.length && !cardPlan.changes.length && !reflectionThreads?.length && !result.reflectionUpdate)),
                topicId: result.topicId ?? context.discussionTopicId,
              })
            : undefined;
          const followUpSource = state.followUp?.messageId;
          if (followUpSource !== undefined && cardPlan?.changes.some(t => (t.status === "paused" || t.status === "declined") && t.sourceIds.includes(followUpSource))) delete state.followUp;
          if (reflectionTurn && (finalAnswer || rehearsal || reminderNotice ||
              (turn?.authorTask && cardPlan?.ending === "settled" && !authorTurn?.acceptsBoundary && !cardPlan.changes.length) ||
              !keepTopicOffer(text, authorTurn, cardPlan?.departureQuote))) {
            reflectionTurn.conversationOffer = undefined;
          }
          if (reflectionTurn?.conversationOffer) {
            answer = reflectionTurn.conversationOffer;
            result.reply = answer;
          }
          if (reflectionTurn && (reflectionTurn.handled || state.reflections || cardPlan?.changes.length)) {
            if (authorTurn?.step === "explore" && cardPlan?.thoughtFacts) {
              const saved = reflectionTurn.threads.find(t => t.flowId === "flow-thought-record" &&
                t.status === "active" && t.lastMessageId === messageId && t.sourceIds.includes(messageId));
              if (saved) saved.thoughtFacts = cardPlan.thoughtFacts;
            }
            const previousCards = reflectionThreads?.filter(t => t.caseId) ?? [];
            const native = cardPlan ? attachExerciseCase(reflectionTurn.threads, cardPlan, messageId) : reflectionTurn.threads;
            const combined = [...native, ...previousCards];
            state.reflections = cardPlan ? commitCardWork(combined, cardPlan, answer, reflectionTurn.conversationOffer ? [] : result.usedCards ?? []) : combined;
          }
          if ((continuity === "new" || authorTurn?.step === "review_draft") && cardPlan?.changes.length) state.reflections = commitCardWork(state.reflections ?? [], cardPlan, answer, result.usedCards ?? []);
          const reflectionInProgress = cardPlan?.changes.length || reflectionTurn?.handled || Boolean(reflection &&
            (reflection.linkedId || result.reflectionUpdate || reflection.threads.some(thread =>
              thread.topicId && thread.topicId === result.topicId &&
              (thread.status === "active" || thread.status === "paused"))));
          if (
            !finalAnswer && !max && !rehearsal && !reminderNotice && !botNotificationsPaused && !retry && !productFeedback && !recallSubject && !removed && result.followUp &&
            (!reflectionInProgress || /(?:напомни|спроси (?:меня )?(?:завтра|потом|через|после))/iu.test(text))
          ) {
            proposedFollowUp = { text: result.followUp, lastAsked: asked?.planned ?? null };
          }
          const tags = useDiary && !rehearsal && !reflectionTurn?.conversationOffer ? readExchangeTags(result.recallTags, result.reply.slice(0, 900)) : undefined;
          if (tags && confirmsOneHypothesis(text)) tags.user = [];
          const recallSources = new Set(recalled.flatMap(item => item.confirmed
            ? [item.messageId, item.confirmed.exchangeId] : [item.messageId]));
          if (confirmed) recallSources.add(confirmed.exchangeId);
          const recalledMessageIds = [...new Set([...recallSources, ...searchable
            .filter(item => item.messageId && recallSources.has(item.messageId))
            .flatMap(item => item.recalledMessageIds ?? [])])].slice(0, 12);
          if (!finalAnswer && !rehearsal && eligibleForReflection && !consentStop && !reflectionInProgress && !reflectionTurn?.conversationOffer && !progressAnswer && !progressQuestions.length) {
            // Use the original evidence even if listening or a question displaced the social writer.
            const skipJoke = authorTurn?.followUpGuard && !authorTurn.frame && cardPlan?.excludedCards?.includes("voice-playful-image");
            const misplaced = needsCare(cardPlan?.appraisal) && (result.socialSticker === "giggle" || result.socialSticker === "hooray");
            if (!max && !misplaced && (!skipJoke || result.socialSticker !== "giggle")) {
              socialSticker = chooseSocialSticker(result.socialSticker, state.recent, text, answer, cardPlan?.sharedMoment);
            }
          }
          // A one-off may become a conversation on the next turn. Remember
          // only the method actually used, never a choice on the user's behalf.
          const applied = Array.isArray(result.usedCards) ? result.usedCards : [];
          const deliveredMethods = !conversational && !removed && !reflectionTurn?.conversationOffer && result.reply.trim()
            ? cardPlan?.cues.filter(c => c.action === "use" && applied.includes(c.card)).map(c => c.card)
            : undefined;
          introductory = reserved === "intro";
          metered = Boolean(remaining) && !personalFact && !(factualRecall && !factualRecall.sources.length) &&
            !(canAskSafety && deliveredSafetyQuestion(answer));
          appendCompanionTurn(state, {
            ...(reserved && !introductory && !metered && !deliveredSafetyQuestion(answer) && { trialService: true as const }),
            ...(reserved && !replyTo && (switchRequest.test(text.trim()) || (pause && detached)) && { trialResetBefore: true as const }),
            ...(reserved && !finalAnswer && eligibleForReflection && !urgent && !consentStop && !productFeedback &&
              !deliveredSafetyQuestion(result.reply) && { trialTurn: true as const }),
            ...(reserved && (cardTopicEnding(cardPlan, result.topicEnding) || authorTurn?.acceptsBoundary) && { trialBoundary: true as const }),
            ...((authorTurn?.step === "draft" || authorTurn?.step === "review_draft") && { authorTask: authorTurn.step }),
            ...(deliveredMethods?.length && { deliveredMethods }),
            ...(rehearsal && { rehearsal: true as const }),
            ...(detached && { startedNewContext: true }),
              ...(detached && { breakupConversation: false }),
              ...(result.breakupConversation !== undefined && { breakupConversation: result.breakupConversation }),
              messageId, at, topicId: productFeedback ? turn?.topicId : result.topicId, user: text.slice(0, 1500), reply: result.reply.slice(0, 900),
              searchable: useDiary && !rehearsal,
              ...(reflectionTurn?.conversationOffer && { offeredConversationChoice: true }),
              ...(authorTurn?.acceptsBoundary && cardPlan?.authorIntent === "stop_exploring" && { stoppedExploring: true as const }),
              ...(tags && { tags: { ...tags, ...(!detached && confirmed && { confirmed }) } }),
              ...(!detached && recalledMessageIds.length && { recalledMessageIds }),
              ...(!episodeDiaryEnabled() && notes.some(note => note.kind === "progress") && {
                progressQuestion: saidProgressQuestion(result.reply, notes.find(note => note.kind === "progress")?.question),
              }),
              ...(retry?.original && { retryOf: retry.original.slice(0, 1500) }),
              ...(replyTo && focus && { replyTo: { author: replyTo.author, text: focus.slice(0, 300), messageId: replyTo.messageId } }),
            }, true, reserved ? freeAnswers + 1 : undefined);
          if (episodeDiaryEnabled() && !privateAside && eligibleForReflection && !progressAnswer && !rehearsal &&
              !factualRecall && !consentStop && !safetyFollowUp && !deliveredSafetyQuestion(answer) &&
              !privateTurn && !fromIntake && !asksMoodHistory(text) && text.length <= 3000) {
            diary = { id:messageId, date, at, text, ...(afterPrivate && { boundary:true }) };
            delete state.diaryPrivateAt;
          }
          if (tester && !urgent && process.env.COMPANION_SHOW_PRACTICE_FOOTER === "true") answer += "\n\n" + result.footer;
        } catch (error) {
          if (reserved === "intro" && state.intake) state.intake.step = "reason";
          const code = !allowed
            ? "daily_limit"
            : error instanceof CompanionModelError
              ? error.code
              : error instanceof Error && error.name === "TimeoutError"
                ? "timeout"
                : "request_failed";
          console.warn("companion_failed", { code });
          metrics.fail(["daily_limit","http_402","http_429"].includes(code) ? "limit"
            : code.includes("timeout") ? "timeout" : "model");
          if (!allowed) {
            answer =
              "Сегодня достигнут лимит ответов компаньона. Продолжим завтра.";
          } else if (
            ["missing_key", "http_401", "http_403", "http_404"].includes(code)
          ) {
            answer =
              "Компаньон сейчас недоступен. Попробуй написать чуть позже.";
          } else if (code === "http_402") {
            answer =
              "AI Tunnel отклонил запрос из-за оплаты. Нужно проверить баланс.";
          } else {
            answer = (code === "content_filtered" ? filteredFoodRestrictionReply(text) : undefined) ??
              "Сейчас не получается ответить. Попробуй отправить сообщение ещё раз чуть позже.";
          }
        }
      }
      if (personalFact && state.personalMemory === previousPersonalMemory) {
        const update = readPersonalUpdates([{ kind: "life", key: personalFact.slice(0, 52), quote: personalFact }], text, state.personalMemory);
        state.personalMemory = applyPersonalUpdates(state.personalMemory, update, messageId);
        if (update.length) {
          answer = "Запомню.";
          metered = false;
          const latest = state.recent.at(-1);
          if (latest?.messageId === messageId) {
            latest.reply = answer;
            if (reserved) latest.trialService = true;
          }
        }
        else if (intakeReply) answer = "Какой короткий факт о тебе запомнить?";
      }
      if (personalFact) notes = [];
      if (reserved === 1 && metered) delete state.followUp;
      let noteText = intakeReply || personalFact ? "" : text;
      if (savePreviousMessage) {
        noteText = saveSource ? "Запиши: " + saveSource : "";
        if (!saveSource) notes = [];
        if (saveSource && state.diaryBatch)
          state.diaryBatch.turns = state.diaryBatch.turns.filter(t => t.id !== turn?.messageId);
      }
      if (episodeDiaryEnabled()) notes = explicitNote(noteText) ? notes.map(n => ({ ...n, feeling: undefined })) : [];
      if (fromIntake || reminderNotice) {
        const latest = state.recent.at(-1);
        if (fromIntake && !closingSticker) answer = greetAfterIntake(answer, state, text);
        if (reminderNotice) answer += "\n\n" + reminderNotice;
        if (latest?.messageId === messageId) {
          latest.user = input.text.slice(0, 1500);
          latest.reply = answer.slice(0, 900);
        }
      }
      state.lastExchangeId = action ? 0 : messageId;
      let committed = false;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) current = await snapshot();
        const withNotes = applyCompanionNotes(
          current.store,
          noteText,
          notes,
          messageId,
          date,
          at,
          conversationNotes,
        );
        // If either topic changed while the companion was answering, defer this verdict to a later turn.
        const sameTopics = topicMerge && (current === modelSnapshot || [topicMerge.left, topicMerge.right].every(w =>
          current.store.themes.find(t => t.id === w.topicId)?.updatedAt ===
          modelSnapshot.store.themes.find(t => t.id === w.topicId)?.updatedAt));
        const withProgress = applyCompanionProgressAnswer(withNotes, progressAnswer, at);
        const next = sameTopics ? applyCompanionMerge(withProgress, topicMerge, at) : withProgress;
        const entryChanges = companionEntryPatch(
          current.store.entries,
          next.entries,
        );
        const byId = new Map(entryChanges.map((entry) => [entry.id, entry]));
        const existing = entryChanges.length
          ? current.original.entries.map((raw: JournalEntry | null) => {
              const updated = raw && byId.get(raw.id);
              if (!updated) return raw;
              byId.delete(updated.id);
              return {
                ...raw,
                body: updated.body,
                feelings: updated.feelings,
                updatedAt: updated.updatedAt,
              };
            })
          : current.original.entries;
        const nextConversation = new Map(
          conversationNotes.map((entry) => [entry.id, entry]),
        );
        if (!explicitNote(noteText)) {
          for (const entry of entryChanges) {
            nextConversation.delete(entry.id);
            nextConversation.set(entry.id, {
              id: entry.id,
              updatedAt: entry.updatedAt,
            });
          }
        }
        const nextState = intakeReply
          ? state
          : {
              ...state,
              ...(state.reflections && { reflections: linkCardTopics(state.reflections, next, messageId) }),
              conversation: {
                lastTurnAt: at,
                notes: [...nextConversation.values()].slice(-6),
              },
            };
        const alreadyKnown = proposedFollowUp && state.followUp && companionFollowUpHasOutcome(next, state);
        if (proposedFollowUp && (!state.followUp ||
          (alreadyKnown ? !sameCompanionFollowUp(state.followUp.text, proposedFollowUp.text) :
            state.followUp.text === proposedFollowUp.lastAsked))) {
          const later = new Date(at);
          later.setUTCDate(later.getUTCDate() + 4);
          nextState.followUp = { messageId, text: proposedFollowUp.text, due: later.toISOString().slice(0, 10), plannedAt: at };
        }
        const staged = intakeReply || action || start ? nextState : stageDelivery(nextState, beforeDelivery, messageId);
        if (staged.pendingDelivery && diary) staged.pendingDelivery.diary = {turn:diary,owner,epoch};
        if (staged.pendingDelivery && introductory) staged.pendingDelivery.introductory = true;
        const snapshotText = sealPrivateRecord(key, JSON.stringify(staged));
        goalPrompt = Boolean(intakeReply && staged.intake?.goal && staged.intake.step === "reason" &&
          staged.intake.reasonPromptId === messageId && answer === prompts[staged.intake.goal]);
        if (goalPrompt && staged.intake) {
          prepared = snapshotText;
          staged.intake.goalPromptDelivered = true;
          acknowledged = sealPrivateRecord(key, JSON.stringify(staged));
        } else if (staged.pendingDelivery) {
          prepared = snapshotText;
          // Keep the entire trial available on failure. Only the acknowledged
          // snapshot reverts to the regular history window on the last debit.
          if (reserved === 1 && metered) trimCompanionHistory(nextState, true);
          acknowledged = sealPrivateRecord(key, JSON.stringify(nextState));
        }
        const exchangeField = "user:" + messageId;
        // A yes enables scheduling in the linked journal, without replacing an existing plan.
        const enableTherapy = intakeReply?.mark === "withPsychologist" && current.store.profile?.therapy !== true;
        const code = await redis.eval<string[], number>(
          `if redis.call('GET',KEYS[4])~=ARGV[4] or redis.call('GET',KEYS[5])~=ARGV[5] then return -1 end
          if redis.sha1hex(redis.call('GET',KEYS[1]) or '')~=ARGV[1] then return 0 end
          if ARGV[2]~='' then redis.call('SET',KEYS[1],ARGV[2]) end
          if ARGV[7]~='' then redis.call('HSET',KEYS[6],ARGV[8],ARGV[7]) end
          redis.call('SET',KEYS[2],ARGV[3]); redis.call('SET',KEYS[3],ARGV[6],'EX',172800); return 1`,
          [
            storeKey,
            key,
            receipt,
            cacheKey,
            key + ":lock",
            exchangeIndex,
          ],
          [
            current.stamp,
            enableTherapy
              ? sealPrivateRecord(storeKey, JSON.stringify({
                  ...current.original, profile: { ...current.original.profile, therapy: true, updatedAt: at },
                }))
              : next === current.store
              ? ""
              : sealPrivateRecord(storeKey, JSON.stringify({
                  ...current.original,
                  entries: [...byId.values(), ...existing],
                  themes: next.themes,
                  themeLinks: next.themeLinks,
                  judgeSettled: next.judgeSettled,
                })),
            snapshotText,
            epoch,
            lease,
            sealPrivateRecord(receipt, JSON.stringify({ text: answer, ...(goalPrompt && { pendingReason: true, retryUntil: Date.now() + 15 * 60_000 }), sessionTip, rows, closingSticker, socialSticker, welcomeSticker, metered, introductory, handoff, lastCredit: reserved === 1 && metered, safetyInvitation: pendingSafety && Boolean(intakeReply), canAskSafety, staged: Boolean(staged.pendingDelivery), sent: false })),
            !action && (!intakeReply || state.nameMessageId === messageId || state.intake?.ageMessageId === messageId || state.intake?.aboutMessageId === messageId || state.personalMemory !== previousPersonalMemory || state.personalRuleQuestion?.messageId === messageId)
              ? sealPrivateRecord(privateHashFieldKey(exchangeIndex, exchangeField), JSON.stringify(exchangeEffects(current.store.entries, entryChanges)))
              : "",
            exchangeField,
          ],
        );
        if (code < 0) throw new Error("journal changed");
        if (code === 1) {
          committed = true;
          break;
        }
      }
      if (!committed) throw new Error("retry companion");
      if (intakeMark && (!firstRequest || state.intake?.step === "done")) await trackBotFunnel({
        userId, username, messenger: max ? "max" : "telegram",
        choice: { step: "intake", mark: firstRequest && privateTurn ? "unknown" : intakeMark },
        goal: intakeMark === "goal" ? state.intake?.goal : undefined,
        topics: collectTopics ? await firstRequestTopics(input.text, plannedTopics) : undefined,
        recurring: firstRequest && !privateTurn && state.intake?.adultConfirmed && hasRecurringSignal(input.text),
      });
      if (!intakeMark && !start && !action && !edit && !privateTurn && state.intake?.step === "done" && text) {
        after(() => landingStep(max ? "max" : "telegram", userId, "activity",
          process.env.BOT_TOKEN?.trim() || process.env.MAX_BOT_TOKEN?.trim() || ""));
      }
    }
    // An older generation can complete after the person has asked for urgent help.
    const latestBoundary = (!action && !start) || goalPrompt || sessionTip || saved?.pendingReason
      ? Number(await redis.get(safetyKey + ":latest")) : 0;
    if (latestBoundary > messageId) {
      await redis.set(receipt, sealPrivateRecord(receipt, '{"sent":true}'), { ex: 172800 });
      return true;
    }
    // A retry after the first send must deliver only the outstanding question.
    if (sessionTip) {
      if (!await deliver(sessionTip, undefined, false, answer)) throw new Error("session tip delivery lease lost");
      if (Number(await redis.get(safetyKey + ":latest")) > messageId) {
        await redis.set(receipt, sealPrivateRecord(receipt, '{"sent":true}'), { ex: 172800 });
        return true;
      }
    }
    // Record text delivery before the optional sticker so retrying the webhook cannot repeat the text.
    const recorded = await deliver(answer, rows, closingSticker);
    if (!recorded) throw new Error("companion delivery lease lost");
    if (welcomeSticker) await sendWelcomeSticker();
    if (metered) await sendPendingNotice();
    if (!max && recorded && socialSticker && !closingSticker && Number((await redis.get(safetyKey + ":latest")) ?? 0) <= messageId) {
      const extraId = await sendCompanionSticker(userId, socialSticker);
      if (extraId && acknowledged) {
        const confirmed = readPrivateJson<CompanionState>(key, acknowledged);
        const latest = confirmed?.recent.at(-1);
        if (latest?.messageId === messageId) {
          latest.sticker = socialSticker;
          await redis.eval(
            `if redis.call('GET',KEYS[2])~=ARGV[1] or redis.call('GET',KEYS[3])~=ARGV[4] then return 0 end
             redis.call('SET',KEYS[3],ARGV[5])
             return redis.call('HSET',KEYS[1],'sticker:user:'..ARGV[2],ARGV[3],'bot:'..ARGV[3],ARGV[2])`,
            [exchangeIndex, key + ":lock", key],
            [lease, String(messageId), String(extraId), acknowledged, sealPrivateRecord(key, JSON.stringify(confirmed))],
          );
        }
      }
    }
    return true;
  } finally {
    stopTyping?.();
    if (reserved) await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end", [wallet + ":lock"], [lease]);
    await redis.eval(
      "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
      [key + ":lock"],
      [lease],
    );
  }
}

export async function dueCompanionQuestion(owner: string, date: string, store: TherapyStore) {
  const redis = getRedis();
  if (!redis) return null;
  const key = stateKey(owner);
  const state = readPrivateJson<CompanionState>(key, await redis.get(key));
  const question = state?.followUp;
  if (!question || state?.intake?.step !== "done" || question.due > date)
    return null;
  const askedKey = key + ":asked";
  const last = readCompanionAsked((await readPrivateTextSnapshot(redis, askedKey)).text);
  const resolution = companionFollowUpResolution(store, state);
  const next = resolution.known ? resolution.question : question.text;
  if (last?.planned === question.text || !next) return null;
  const text = companionDisplayText(next);
  return {
    text,
    delivered: () => redis.set(askedKey, sealPrivateRecord(askedKey, JSON.stringify({planned: question.text, sent: text}))),
  };
}
