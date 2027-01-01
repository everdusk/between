import { createHash } from "node:crypto";
import { diaryEmbeddingDimensions, embedDiaryTexts } from "./diary-embedding";
import { diaryGeminiDimensions, embedDiaryGemini } from "./diary-gemini-embedding";
import { diarySearchSubject, diaryTerms } from "./diary-search-terms";
import { conflictsWithDiarySubject } from "./diary-search-subject";
import { declinesDiaryMemory, visibleJournal } from "./companion-diary-entry";
import { diaryGeminiSearchKey, diarySearchKey } from "./diary-search-keys";
import { reconcileReflectionTopics, type ReflectionThread } from "./companion-flow";
import { labelLegacyCompanionFragments, searchableCompanionTurns, type CompanionState, type CompanionTurn } from "./companion-memory";
import { normalizeStore } from "./migrate";
import { privateStorageKeyId, readPrivateJson, sealPrivateRecord } from "./private-storage";
import { getRedis, readPrivateTextSnapshot, readUserStoreSnapshot, storeKey } from "./redis";
import { visiblePilotTopic } from "./theme-review";
import { isReviewJournal } from "./review-owner";
import { entriesForTheme } from "./themes";
import type { TherapyStore } from "./types";

type SourceKind = "note" | "topic" | "reflection" | "exchange";
type Source = { key: string; kind: SourceKind; id: string; text: string; digest: string };
type Vector = { digest: string; vector: string };
type Index = { version: 1; vectors: Record<string, Vector> };

export type DiarySearchMatches = {
  entries: Map<string, string>;
  topicIds: Set<string>;
  reflectionIds: Set<string>;
  exchanges?: { messageId: number; at?: string; user: string; assistant: string;
    confirmed?: { tag: string; exchangeId: number; quote: string; earlierUser: string } }[];
  relatedTopicId?: string;
  relatedEntryId?: string;
  restrictLooseRecall?: true;
  encoder?: "gemini" | "e5";
};

const companionKey = (owner: string) => `between:user:${owner}:companion`;
const emptyIndex = (): Index => ({ version: 1, vectors: {} });

async function diaryGeminiKey(owner: string) {
  const flag = process.env.COMPANION_DIARY_GEMINI_OWNER;
  if (!flag || (flag === "pinned-telegram-pilot" ? !await isReviewJournal(owner) : flag !== owner)) return;
  const key = process.env.AITUNNEL_API_KEY?.trim().replace(/^(["'])([\s\S]*)\1$/u, "$2")
    .replace(/^Bearer\s+/iu, "").replace(/\s+/gu, "");
  return key || undefined;
}

export async function diaryGeminiEnabled(owner: string) {
  return Boolean(await diaryGeminiKey(owner));
}

export async function smokeDiaryGemini(owner: string) {
  const key = await diaryGeminiKey(owner);
  if (!key) throw new Error("gemini_pilot_disabled");
  return (await embedDiaryGemini(["Вымышленная запись для проверки поиска."], "passage", key)).encoded.length;
}
function hash(text: string) {
  return createHash("sha256").update(text).digest("base64url");
}

function chunks(text: string) {
  const paragraphs = text.trim().split(/\n\s*\n/u);
  const segments: string[] = [];
  let pending = "";
  for (const paragraph of paragraphs) {
    for (const part of paragraph.match(/[\s\S]{1,740}(?=\s|$)|[\s\S]{1,740}/gu) ?? []) {
      if (pending && pending.length + part.length + 2 > 760) {
        segments.push(pending);
        pending = "";
      }
      pending = [pending, part.trim()].filter(Boolean).join("\n\n");
    }
  }
  if (pending) segments.push(pending);
  return segments;
}

export function diarySearchSources(store: TherapyStore, reflections: ReflectionThread[], turns: CompanionTurn[] = [], external = false) {
  if (external) {
    store = visibleJournal(store);
    turns = turns.filter(turn => !declinesDiaryMemory(turn.user));
  }
  const documents: Source[] = [];
  const add = (kind: SourceKind, id: string, value: string) => {
    chunks(value).forEach((text, index) => {
      documents.push({ key: `${kind}:${id}:${index}`, kind, id, text, digest: hash(text) });
    });
  };
  const dropped = new Set(store.droppedEntryIds);
  const topics = store.themes.filter(visiblePilotTopic);
  const visibleTopics = new Set(topics.map(topic => topic.id));
  for (const topic of topics) {
    const text = external ? topic.title : [...new Set([topic.title, topic.summary, topic.outcome,
      ...topic.review?.slice(-4).map(event => event.text) ?? []])].filter(Boolean).join("\n\n");
    add("topic", topic.id, text);
  }
  for (const thread of reflections) {
    if (thread.status === "offered" || thread.status === "declined" ||
        (thread.topicId && !visibleTopics.has(thread.topicId)) || (external && declinesDiaryMemory(thread.origin.quote))) continue;
    add("reflection", thread.id, [thread.origin.quote, thread.plan?.confirmed, external ? undefined : thread.plan?.proposal,
      ...thread.evidence.map(item => item.quote)].filter((text): text is string => Boolean(text && (!external || !declinesDiaryMemory(text)))).join("\n\n"));
  }
  for (const entry of store.entries) {
    if (!dropped.has(entry.id) && entry.body.trim() && (!external || !declinesDiaryMemory(entry.body))) {
      add("note", entry.id, external ? entry.body : [entry.body, entry.reflection?.insight].filter(Boolean).join("\n\n"));
    }
  }
  for (const turn of turns) {
    if (!turn.messageId) continue;
    const confirmed = confirmedHypothesis(turn, turns);
    add("exchange", String(turn.messageId), [
      ...(confirmed ? [confirmed.tag, confirmed.quote, confirmed.earlierUser.slice(0, 120)] : []),
      turn.user.slice(0, 300), ...turn.tags?.user ?? [],
      ...turn.tags?.assistant ?? [], turn.reply.slice(0, 180),
    ].filter(Boolean).join(" · ").slice(0, 710));
  }
  return documents;
}

function readIndex(key: string, ciphertext: unknown) {
  const index = readPrivateJson<Index>(key, ciphertext);
  return index?.version === 1 ? index : emptyIndex();
}

export async function refreshDiarySearch(owner: string, batches = 1, usePilotEncoder = false, channelKey = companionKey(owner)) {
  const gemini = usePilotEncoder ? await diaryGeminiKey(owner) : undefined;
  if (!gemini) return refreshDiaryIndex(owner, batches, channelKey);
  const [pilot, standby] = await Promise.allSettled([
    refreshDiaryIndex(owner, batches, channelKey, gemini),
    refreshDiaryIndex(owner, batches, channelKey),
  ]);
  if (standby.status === "rejected") console.info("companion_diary_standby_refresh_failed");
  if (pilot.status === "rejected") throw pilot.reason;
  return pilot.value;
}

async function refreshDiaryIndex(owner: string, batches: number, companion: string, gemini?: string) {
  const redis = getRedis();
  if (!redis || !privateStorageKeyId()) throw new Error("Diary storage unavailable");
  const diary = storeKey(owner);
  const key = gemini ? diaryGeminiSearchKey(owner) : diarySearchKey(owner);
  const [snapshot, state, saved] = await Promise.all([
    readUserStoreSnapshot(redis, diary),
    readPrivateTextSnapshot(redis, companion),
    readPrivateTextSnapshot(redis, key),
  ]);
  const store = snapshot.original && normalizeStore(snapshot.original);
  if (!store) return { notes: 0, topics: 0, reflections: 0, exchanges: 0, remaining: 0, conflict: false };
  const companionState = readPrivateJson<CompanionState>(companion, state.text);
  const threads = reconcileReflectionTopics(companionState?.reflections, store) ?? [];
  const searchStore = gemini ? labelLegacyCompanionFragments(store, companionState) : store;
  const sources = diarySearchSources(searchStore, threads, searchableCompanionTurns(companionState), Boolean(gemini));
  const existing = readIndex(key, saved.text);
  const vectors: Index["vectors"] = {};
  const missing = sources.filter(source => {
    const vector = existing.vectors[source.key];
    if (!vector || vector.digest !== source.digest) return true;
    vectors[source.key] = vector;
    return false;
  });
  const batchSize = gemini ? 6 : 12;
  for (let offset = 0; offset < Math.min(missing.length, batches * batchSize); offset += batchSize) {
    const batch = missing.slice(offset, offset + batchSize);
    const texts = batch.map(source => source.text);
    const encoded = await (gemini
      ? embedDiaryGemini(texts, "passage", gemini).then(result => result.encoded)
      : embedDiaryTexts(texts, "passage")).catch(error => {
      if (error instanceof Error && error.message === "encoder_unavailable") throw error;
      if (gemini && error instanceof Error) {
        if (error.name === "TimeoutError") throw new Error("diary_gemini_timeout");
        if (/^diary_gemini_(?:http_\d{3}|count|vector|norm)$/u.test(error.message)) throw error;
      }
      throw new Error("embedding_batch_failed");
    });
    batch.forEach((source, i) => { vectors[source.key] = { digest: source.digest, vector: encoded[i] }; });
  }
  const changed = missing.length > 0 || sources.length !== Object.keys(existing.vectors).length;
  const committed = !changed || Number(await redis.eval<string[], number>(
    `for i=1,3 do
      if redis.sha1hex(redis.call('GET',KEYS[i]) or '') ~= ARGV[i] then return 0 end
     end
     redis.call('SET',KEYS[3],ARGV[4]); return 1`,
    [diary, companion, key], [snapshot.stamp, state.stamp, saved.stamp,
      sealPrivateRecord(key, JSON.stringify({ version: 1, vectors } satisfies Index))],
  )) === 1;
  const indexed = sources.filter(source => committed ? Boolean(vectors[source.key]) :
    existing.vectors[source.key]?.digest === source.digest);
  return {
    notes: new Set(indexed.filter(source => source.kind === "note").map(source => source.id)).size,
    topics: new Set(indexed.filter(source => source.kind === "topic").map(source => source.id)).size,
    reflections: new Set(indexed.filter(source => source.kind === "reflection").map(source => source.id)).size,
    exchanges: new Set(indexed.filter(source => source.kind === "exchange").map(source => source.id)).size,
    remaining: sources.length - indexed.length, conflict: !committed,
  };
}

function dot(query: Buffer, candidate: string, dimensions = diaryEmbeddingDimensions) {
  const bytes = Buffer.from(candidate, "base64");
  if (bytes.length !== query.length || query.length !== dimensions * 4) return -1;
  let score = 0;
  for (let offset = 0; offset < bytes.length; offset += 4) {
    score += query.readFloatLE(offset) * bytes.readFloatLE(offset);
  }
  return score;
}

export function semanticDiaryQuery(text: string, previous?: string, topicFirst = false) {
  const clean = text.trim();
  if (topicFirst) {
    if (!clean || /^(?:спасибо(?: большое)?|до (?:свидания|завтра)|понятно|хорошо|поговорим потом)[.!… ]*$/iu.test(clean)) return;
    const subject = diarySearchSubject(clean, previous);
    if (subject) return clean.slice(0, 420) + "\n" + subject;
    return diaryTerms(clean).size ? clean.slice(0, 700) : undefined;
  }
  if (clean.length < 10 || /^(?:спасибо(?: большое)?|до (?:свидания|завтра)|понятно|хорошо|поговорим потом)[.!… ]*$/iu.test(clean)) return;
  // A short continuation needs a subject. A full query should stand on its own.
  return previous && clean.split(/\s+/u).length <= 6
    ? clean.slice(0, 420) + "\n" + previous.slice(0, 280)
    : clean.slice(0, 700);
}

export async function searchCompanionDiary(
  owner: string,
  store: TherapyStore,
  reflections: ReflectionThread[],
  query: string,
  turns?: CompanionTurn[],
  usePilotEncoder = false,
  encodeLocal = embedDiaryTexts,
): Promise<DiarySearchMatches | undefined> {
  const redis = getRedis();
  if (!redis || !privateStorageKeyId()) return;
  const gemini = usePilotEncoder && !declinesDiaryMemory(query) ? await diaryGeminiKey(owner) : undefined;
  if (gemini) {
    try {
      const visibleStore = visibleJournal(store);
      const sources = diarySearchSources(visibleStore, reflections, turns, true);
      const key = diaryGeminiSearchKey(owner);
      const index = readIndex(key, (await readPrivateTextSnapshot(redis, key)).text);
      const covered = sources.filter(source => index.vectors[source.key]?.digest === source.digest).length;
      if (covered > 0 && covered >= sources.length * 0.8) {
        const { encoded } = await embedDiaryGemini([query], "query", gemini);
        const matches = rankDiarySearch(visibleStore, sources, index.vectors, query, encoded[0], turns, "gemini");
        if (matches) return { ...matches, encoder: "gemini" };
      }
    } catch { console.info("companion_diary_gemini_fallback"); }
  }
  const key = diarySearchKey(owner);
  const { text } = await readPrivateTextSnapshot(redis, key);
  const index = readIndex(key, text);
  // An exchange can contribute immediately through words while its embedding is queued.
  const vector = Object.keys(index.vectors).length ? (await encodeLocal([query], "query").catch(error => {
    if (!gemini) throw error;
    return [];
  }))[0] : undefined;
  const matches = rankDiarySearch(store, diarySearchSources(store, reflections, turns), index.vectors, query, vector, turns, gemini ? "e5-fallback" : "e5");
  if (matches) return { ...matches, encoder: "e5" };
}

const overlap = (left: Set<string>, right: Set<string>) => [...left].filter(word => word.length >= 3 && right.has(word));

function confirmedHypothesis(turn: CompanionTurn, turns: CompanionTurn[]) {
  const confirmed = turn.tags?.confirmed;
  const parent = confirmed && turns.find(item => item.messageId === confirmed.exchangeId);
  if (!confirmed || !parent || parent.tags?.hypothesis?.tag !== confirmed.tag) return;
  return { ...confirmed, quote: parent.tags.hypothesis.quote, earlierUser: parent.user.slice(0, 300) };
}

export function rankDiarySearch(
  store: TherapyStore, sources: Source[], vectors: Index["vectors"], query: string,
  encodedQuery?: string, turns?: CompanionTurn[],
  encoder: "e5" | "gemini" | "e5-fallback" = "e5",
): DiarySearchMatches | undefined {
  const queryVector = encodedQuery ? Buffer.from(encodedQuery, "base64") : undefined;
  const gemini = encoder === "gemini";
  const restrictLooseRecall = encoder !== "e5";
  const dimensions = gemini ? diaryGeminiDimensions : diaryEmbeddingDimensions;
  const hits = sources.filter(source => !restrictLooseRecall || !conflictsWithDiarySubject(query, source.text)).map(source => {
    const cached = vectors[source.key];
    const vector = cached?.digest === source.digest ? cached.vector : undefined;
    return { source, vector, score: queryVector && vector ? dot(queryVector, vector, dimensions) : -1 };
  });
  const ranked = hits.filter(hit => hit.score >= (gemini ? 0.72 : 0.81)).sort((a, b) => b.score - a.score);
  const entries = new Map<string, string>();
  const topicIds = new Set<string>();
  const reflectionIds = new Set<string>();
  const words = diaryTerms(query);
  const bestByKind = new Map<SourceKind, number>();
  for (const { source, score } of ranked) {
    if (!bestByKind.has(source.kind)) bestByKind.set(source.kind, score);
  }
  for (const { source, score } of ranked) {
    // Short, unrelated passages can score above the encoder's general cutoff.
    if (turns && (source.kind === "note" || source.kind === "topic") && score < (gemini ? 0.78 : 0.86)) {
      const shared = overlap(words, diaryTerms(source.text)).length;
      const best = bestByKind.get(source.kind) ?? score;
      if (gemini) {
        const competing = hits.reduce((highest, hit) =>
          hit.source.kind === source.kind && hit.source.id !== source.id ? Math.max(highest, hit.score) : highest, -1);
        // A close match alone is weak evidence when another record points to a different episode.
        if (shared < 2 && !(score === best && score - competing >= 0.035)) continue;
      } else if (shared < 2 && !(shared && score >= best - 0.015)) continue;
    }
    if (source.kind === "note" && entries.size < 3 && !entries.has(source.id)) entries.set(source.id, source.text);
    if (source.kind === "topic" && topicIds.size < 2) topicIds.add(source.id);
    if (source.kind === "reflection" && reflectionIds.size < 2) reflectionIds.add(source.id);
  }
  const strict = restrictLooseRecall ? { restrictLooseRecall: true as const } : {};
  if (!turns) return ranked.length || restrictLooseRecall ? { entries, topicIds, reflectionIds, ...strict } : undefined;

  const exchangesById = new Map(turns.map(turn => [String(turn.messageId), turn]));
  const exchangeHits = hits.flatMap(hit => {
    const turn = hit.source.kind === "exchange" ? exchangesById.get(hit.source.id) : undefined;
    if (!turn?.messageId) return [];
    const confirmed = confirmedHypothesis(turn, turns);
    const userTopics = [turn.user, ...turn.tags?.user ?? [], confirmed?.tag, confirmed?.earlierUser].filter(Boolean).join(" ");
    const shared = overlap(words, diaryTerms(userTopics)).length;
    const tagMatch = Boolean(confirmed && overlap(words, diaryTerms(confirmed.tag)).length >= 1);
    return shared >= 2 || (shared >= 1 && hit.score >= (gemini ? 0.74 : 0.81)) || hit.score >= (gemini ? 0.81 : 0.88)
      ? [{ ...hit, turn, confirmed, userTopics, rank: Math.max(0, hit.score) + Math.min(shared, 4) * 0.045 +
        (tagMatch ? 0.1 : 0) }]
      : [];
  }).sort((a, b) => b.rank - a.rank);
  const picked = exchangeHits.slice(0, 2);
  const exchanges = picked.map(({ turn, confirmed }) => ({
    messageId: turn.messageId!, at: turn.at, user: turn.user.slice(0, 350), assistant: turn.reply.slice(0, 320),
    ...(confirmed && { confirmed }),
  }));
  const directNotes = ranked.filter(hit => hit.source.kind === "note" && (!gemini || entries.has(hit.source.id)) &&
    (hit.score >= (gemini ? 0.81 : 0.87) || overlap(words, diaryTerms(hit.source.text)).length >= 2))
    .filter((hit, i, all) => all.findIndex(item => item.source.id === hit.source.id) === i).slice(0, 2);
  const anchors = [
    ...picked.map(hit => ({ text: hit.userTopics, vector: hit.vector })),
    ...directNotes.map(hit => ({ text: hit.source.text, vector: hit.vector })),
  ].map(item => ({ words: diaryTerms(item.text), vector: item.vector ? Buffer.from(item.vector, "base64") : undefined }));
  const primaryNote = directNotes.find(hit => overlap(words, diaryTerms(hit.source.text)).length >= 2)?.source.id
    ?? directNotes[0]?.source.id;
  const eligible = restrictLooseRecall ? new Set(hits.filter(hit => hit.source.kind === "note").map(hit => hit.source.id)) : undefined;
  const related = pickRelatedDiaryTopic(store, hits, anchors, words, primaryNote, dimensions, gemini ? 0.82 : 0.85, eligible);
  if (!restrictLooseRecall && !entries.size && !topicIds.size && !reflectionIds.size && !exchanges.length && !related) return;
  return { entries, topicIds, reflectionIds, exchanges, ...related, ...strict };
}

function pickRelatedDiaryTopic(
  store: TherapyStore, hits: { source: Source; vector?: string }[],
  anchors: { words: Set<string>; vector?: Buffer }[], queryWords: Set<string>, primaryNote?: string,
  dimensions = diaryEmbeddingDimensions, bridgeCutoff = 0.85, eligible?: Set<string>,
) {
  if (!anchors.length) return;
  const dropped = new Set(store.droppedEntryIds);
  const entries = store.entries.filter(entry => !dropped.has(entry.id) && entry.body.trim() && (!eligible || eligible.has(entry.id)));
  const byEntry = new Map<string, string[]>();
  for (const hit of hits) {
    if (hit.source.kind === "note" && hit.vector) {
      const chunks = byEntry.get(hit.source.id) ?? [];
      chunks.push(hit.vector);
      byEntry.set(hit.source.id, chunks);
    }
  }
  const related = store.themes.filter(visiblePilotTopic).flatMap(topic => {
    const linked = entriesForTheme(topic, entries, store.themeLinks);
    if (linked.some(entry => entry.id === primaryNote)) return [];
    return linked.flatMap(entry => {
      const bodyTerms = diaryTerms(entry.body);
      const topicalTerms = diaryTerms(topic.title + " " + topic.summary);
      const rank = Math.max(...anchors.map(anchor => {
        const shared = overlap(anchor.words, bodyTerms).filter(word => !queryWords.has(word));
        if (!shared.length) return 0;
        const vector = anchor.vector;
        const affinity = vector
          ? Math.max(0, ...(byEntry.get(entry.id) ?? []).map(encoded => dot(vector, encoded, dimensions)))
          : 0;
        // A related topic needs a bridge in the user's own words, even when vector similarity is high.
        if (shared.length < 2 && affinity < bridgeCutoff) return 0;
        return Math.min(shared.length, 4) * 0.12 + overlap(anchor.words, topicalTerms).length * 0.035 + affinity;
      }));
      return rank ? [{ relatedTopicId: topic.id, relatedEntryId: entry.id, rank, date: entry.date }] : [];
    });
  }).sort((a, b) => b.rank - a.rank || b.date.localeCompare(a.date))[0];
  if (related) return { relatedTopicId: related.relatedTopicId, relatedEntryId: related.relatedEntryId };
}
