import { createHash, timingSafeEqual } from "node:crypto";
import { normalizeAitunnelKey } from "@/app/api/brief/route";
import { diaryGeminiEnabled, refreshDiarySearch, searchCompanionDiary, semanticDiaryQuery, smokeDiaryGemini } from "@/lib/companion-diary-search";
import { reconcileReflectionTopics, reflectionContext } from "@/lib/companion-flow";
import { companionContext, labelLegacyCompanionFragments, readCompanionReply, searchableCompanionTurns, type CompanionState } from "@/lib/companion-memory";
import { askCompanion, companionConversationModel } from "@/lib/companion-model";
import { embedDiaryTexts } from "@/lib/diary-embedding";
import { MOOD_SLOTS, moodPollsOpen, POLL_HOURS } from "@/lib/digest";
import { messengerUsername } from "@/lib/due-mood";
import { companionMoodHistory, moodCheckinHours } from "@/lib/mood-history";
import { readPrivateJson } from "@/lib/private-storage";
import { getRedis, getUserTimezone, loadUserStore, loadWeekAccess } from "@/lib/redis";
import { pingsReduced } from "@/lib/trial-cycle";
import { resolveJournalId } from "@/lib/web-account-store";
import { accessForUser } from "@/lib/week-access";
import { resolveTimeZone, todayInTimeZone } from "@/lib/zoned";

export const maxDuration = 180;

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function permitted(req: Request) {
  const secret = process.env.COMPANION_DIARY_PILOT_KEY;
  const received = req.headers.get("authorization");
  if (!secret || !received?.startsWith("Bearer ")) return false;
  const expected = Buffer.from(secret);
  const value = Buffer.from(received.slice(7));
  return expected.length === value.length && timingSafeEqual(expected, value);
}

function permitsTemporaryAccess(req: Request, credential: string | undefined) {
  const authorization = req.headers.get("authorization");
  const [expires, hash] = credential?.split(":") ?? [];
  const expiration = Number(expires);
  if (!authorization?.startsWith("Bearer ") || !Number.isSafeInteger(expiration) || expiration <= Date.now() ||
      !hash || !/^[0-9a-f]{64}$/u.test(hash)) return false;
  const digest = createHash("sha256").update(authorization.slice(7)).digest();
  return timingSafeEqual(digest, Buffer.from(hash, "hex"));
}

async function moodStatus(owner: string, user: number) {
  const [store, zone, record, username] = await Promise.all([
    loadUserStore(owner), getUserTimezone(owner), loadWeekAccess(owner), messengerUsername(String(user), "telegram"),
  ]);
  const now = new Date();
  const timeZone = resolveTimeZone(zone);
  const today = todayInTimeZone(timeZone, now);
  const access = accessForUser(record, { id: user, username }, process.env.WEEK_EXEMPT_USER_IDS, now);
  const enabled = store.notify.moodPolls && moodPollsOpen({
    onboardingOpen: false, paused: access.view.paused, status: access.view.status,
  });
  const reduced = pingsReduced(access.record.openedAt, store.entries, now, store.notify.updatedAt);
  const hours = enabled && !reduced ? moodCheckinHours(store, today, timeZone) : undefined;
  const configured = enabled && !reduced
    ? MOOD_SLOTS.filter(slot => store.notify.moodFrequency !== "evening" || slot === "evening")
      .map(slot => ({ slot, hour: hours?.[slot] ?? POLL_HOURS[slot] }))
    : [];
  return json({ enabled, reduced, timeZone, configured,
    changed: configured.some(({ slot, hour }) => hour !== POLL_HOURS[slot]),
    daysWithMarks: companionMoodHistory(store, today, timeZone)?.daysWithMarks ?? 0 });
}

/** Rebuild the pinned owner's derived index or check recall without modifying their chat. */
export async function POST(req: Request) {
  const admin = permitted(req);
  const geminiBootstrap = !admin && permitsTemporaryAccess(req, process.env.COMPANION_DIARY_GEMINI_BOOTSTRAP);
  const moodAccess = !admin && permitsTemporaryAccess(req, process.env.COMPANION_DIARY_MOOD_STATUS);
  if (!admin && !geminiBootstrap && !moodAccess) return json({ error: "not_found" }, 404);
  const payload = await req.json().catch(() => undefined);
  const geminiAction = ["index-gemini", "check-gemini", "smoke-gemini"].includes(payload?.action);
  const moodAction = payload?.action === "check-mood";
  if (!admin && !(geminiBootstrap && geminiAction) && !(moodAccess && moodAction)) return json({ error: "not_found" }, 404);
  const redis = getRedis();
  if (!redis) return json({ error: "storage_unavailable" }, 503);
  if (!geminiAction && !moodAction && !["index", "check", "smoke", "lookup"].includes(payload?.action)) return json({ error: "invalid_action" }, 400);
  try {
    if (payload.action === "smoke") {
      const start = performance.now();
      const [vector] = await embedDiaryTexts(["Вымышленная запись для проверки локального поиска."], "query");
      return json({ ok: true, dimension: Buffer.from(vector, "base64").length / 4, ms: Math.round(performance.now() - start) });
    }
    const user = Number(await redis.get("between:pilot:weekly-review:telegram-id"));
    if (!Number.isSafeInteger(user) || user <= 0) return json({ error: "pilot_owner_not_pinned" }, 404);
    const owner = await resolveJournalId(user);
    if (moodAction) return await moodStatus(owner, user);
    if (geminiAction && !await diaryGeminiEnabled(owner)) return json({ error: "gemini_pilot_disabled" }, 409);
    if (payload.action === "smoke-gemini") {
      return json({ model: "gemini-embedding-2", vectors: await smokeDiaryGemini(owner) });
    }
    if (payload.action === "index-gemini") {
      const progress = await refreshDiarySearch(owner, 1, true);
      return json({ model: "gemini-embedding-2", ...progress }, progress.conflict ? 409 : 200);
    }
    if (payload.action === "check-gemini") {
      const key = `between:user:${owner}:companion`;
      const [store, raw] = await Promise.all([loadUserStore(owner), redis.get(key)]);
      const state = readPrivateJson<CompanionState>(key, raw);
      const threads = reconcileReflectionTopics(state?.reflections, store) ?? [];
      const search = await searchCompanionDiary(owner, labelLegacyCompanionFragments(store, state), threads,
        "Что я обсуждала, когда плохо спала?", searchableCompanionTurns(state), true);
      return json({ encoder: search?.encoder, notes: search?.entries.size ?? 0, topics: search?.topicIds.size ?? 0,
        exchanges: search?.exchanges?.length ?? 0 }, search?.encoder === "gemini" ? 200 : 503);
    }
    if (payload.action === "index") {
      const progress = await refreshDiarySearch(owner, 10);
      return json(progress, progress.conflict ? 409 : 200);
    }

    const query = typeof payload.query === "string" ? payload.query.trim() : "";
    const facts: string[] = Array.isArray(payload.facts)
      ? payload.facts.flatMap((fact: unknown) =>
        typeof fact === "string" && fact.trim().length >= 5 ? [fact.trim().slice(0, 100)] : [],
      ).slice(0, 8)
      : [];
    if (query.length < (payload.action === "lookup" ? 2 : 10) || query.length > 700) return json({ error: "invalid_query" }, 400);
    const key = `between:user:${owner}:companion`;
    const started = performance.now();
    const [store, raw] = await Promise.all([loadUserStore(owner), redis.get(key)]);
    const state = readPrivateJson<CompanionState>(key, raw);
    const threads = reconcileReflectionTopics(state?.reflections, store) ?? [];
    if (payload.action === "lookup") {
      // This action never generates a reply, calls AI Tunnel, or modifies the owner’s state.
      const previous = typeof payload.previous === "string" && payload.previous.trim()
        ? { user: payload.previous.trim().slice(0, 700), reply: "" } : undefined;
      const baselineQuery = semanticDiaryQuery(query, previous?.user);
      const updatedQuery = semanticDiaryQuery(query, previous?.user, true);
      const baselineSemantic = baselineQuery ? await searchCompanionDiary(owner, store, threads, baselineQuery) : undefined;
      const updatedSemantic = updatedQuery
        ? await searchCompanionDiary(owner, store, threads, updatedQuery, searchableCompanionTurns(state))
        : undefined;
      const baseline = companionContext(store, query, previous, [], [], baselineSemantic);
      const updated = companionContext(store, query, previous, [], [], updatedSemantic, true);
      const match = (text: string, fact: string) =>
        text.toLowerCase().replace(/ё/gu, "е").includes(fact.toLowerCase().replace(/ё/gu, "е"));
      const dropped = new Set(store.droppedEntryIds);
      const available = store.entries.filter(entry => !dropped.has(entry.id));
      const evidence = (context: typeof updated) => ({
        notes: context.notes.length,
        matches: facts.map(fact => {
          const index = context.notes.findIndex(note => match(note.text + " " + (note.reflection ?? ""), fact));
          return index < 0 ? null : {
            rank: index + 1,
            date: context.notes[index].date,
            fromTopic: Boolean(context.notes[index].topicIds?.length),
          };
        }),
      });
      return json({
        baseline: evidence(baseline),
        updated: evidence(updated),
        exists: facts.map(fact => available.some(entry => match(entry.body + " " + (entry.reflection?.insight ?? ""), fact))),
        recalledExchanges: updatedSemantic?.exchanges?.length ?? 0,
        confirmedLinks: updatedSemantic?.exchanges?.filter(item => item.confirmed).length ?? 0,
        relatedTopic: "relatedTopicId" in updated && Boolean(updated.relatedTopicId),
        contextUsed: Boolean(previous),
        paidCalls: 0,
        ms: Math.round(performance.now() - started),
      });
    }
    const semantic = await searchCompanionDiary(owner, store, threads, query);
    const naturalContext = companionContext(store, query, undefined, [], [], semantic);
    const anchors: string[] = Array.isArray(payload.anchors)
      ? payload.anchors.filter((value: unknown): value is string =>
          typeof value === "string" && value.trim().length >= 8 && value.length <= 100).slice(0, 5)
      : [];
    const dropped = new Set(store.droppedEntryIds);
    const candidates = store.entries.filter(entry => !dropped.has(entry.id));
    const anchorsIn = (text: string) => anchors.find(anchor => text.toLowerCase().includes(anchor.toLowerCase()));
    const anchorNote = anchors.flatMap(anchor => candidates.filter(entry => entry.body.toLowerCase().includes(anchor.toLowerCase())))[0];
    const selectedNaturally = anchorNote && naturalContext.notes.some(note => note.id === anchorNote.id &&
      anchorsIn(note.text));
    const anchor = anchorNote && anchorsIn(anchorNote.body);
    const anchorAt = anchor ? Math.max(0, anchorNote.body.toLowerCase().indexOf(anchor.toLowerCase()) - 100) : 0;
    const context = payload.forceAnchor === true && anchorNote
      ? {
          ...naturalContext,
          relatedPriorNoteIds: payload.skipRecallPrompt === true ? [] :
            [...new Set([anchorNote.id, ...naturalContext.relatedPriorNoteIds ?? []])],
          notes: [{
            id: anchorNote.id, date: anchorNote.date, topicIds: undefined,
            text: anchorNote.body.slice(anchorAt, anchorAt + 650), feelings: anchorNote.feelings,
            reflection: anchorNote.reflection?.insight.slice(0, 180),
          }, ...naturalContext.notes.filter(note => note.id !== anchorNote.id)],
        }
      : naturalContext;
    const reflection = reflectionContext(threads, query, undefined, context.discussionTopicId, semantic?.reflectionIds);
    const baseline = companionContext(store, query);
    const retrievalMs = Math.round(performance.now() - started);
    const relevantText = [
      ...context.notes.map(note => note.text),
      ...context.notes.map(note => note.reflection),
      ...context.topics.flatMap(topic => "history" in topic ? [topic.summary, topic.outcome, ...topic.history ?? []] : []),
      ...reflection?.threads.flatMap(thread => [thread.startedWith, thread.plan?.confirmed, ...thread.evidence.map(item => item.text)]) ?? [],
    ].filter(Boolean).join(" ").toLowerCase();
    const lexicalText = [
      ...baseline.notes.map(note => note.text),
      ...baseline.topics.flatMap(topic => "history" in topic ? [topic.summary, topic.outcome, ...topic.history ?? []] : []),
    ].filter(Boolean).join(" ").toLowerCase();
    const answer = await askCompanion({
      conversationModel: companionConversationModel,
      apiKey: normalizeAitunnelKey(process.env.AITUNNEL_API_KEY),
      base: (process.env.AITUNNEL_BASE_URL?.trim() || "https://api.aitunnel.ru/v1").replace(/\/+$/, ""),
      message: query,
      gender: state?.gender,
      knowledgeBaseId: process.env.COMPANION_KNOWLEDGE_BASE_ID ??
        (process.env.VERCEL_ENV === "production" ? "kb_between-priemy-obscheniya-sjsakm" : undefined),
      context: { diary: context, reflection, preferences: { address: state?.address, gender: state?.gender } },
      read: raw => readCompanionReply(raw, query, context).reply,
    });
    return json({
      semanticUsed: Boolean(semantic),
      semanticNotes: semantic?.entries.size ?? 0,
      semanticTopics: semantic?.topicIds.size ?? 0,
      semanticReflections: semantic?.reflectionIds.size ?? 0,
      retrievalMs,
      factsInLexicalContext: facts.map(fact => lexicalText.includes(fact.toLowerCase())),
      factsInContext: facts.map(fact => relevantText.includes(fact.toLowerCase())),
      factsInReply: facts.map(fact => answer.toLowerCase().includes(fact.toLowerCase())),
      ...(anchors.length && {
        anchorFound: Boolean(anchorNote),
        anchorDate: anchorNote?.date,
        selectedNaturally: Boolean(selectedNaturally),
        priorNoteDates: naturalContext.notes.filter(note => naturalContext.relatedPriorNoteIds?.includes(note.id)).map(note => note.date),
      }),
      ...(payload.showReply === true && anchors.length && { reply: answer }),
    });
  } catch (error) {
    const reason = error instanceof Error && (["encoder_unavailable", "embedding_batch_failed", "Diary storage unavailable",
      "Private storage keyring is required", "Private storage authentication failed"].includes(error.message) ||
      (geminiAction && /^diary_gemini_(?:http_\d{3}|timeout|count|vector|norm)$/u.test(error.message)))
      ? error.message : "pilot_failed";
    console.info("companion_diary_pilot_failed", { action: payload.action, reason, type: error instanceof Error ? error.name : "unknown" });
    return json({ error: reason }, 503);
  }
}
