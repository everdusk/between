import { createHash } from "node:crypto";
import { diaryEmbeddingDimensions, embedDiaryTexts } from "./diary-embedding";
import { diarySearchSubject, diaryTerms } from "./diary-search-terms";
import { reconcileReflectionTopics, type ReflectionThread } from "./companion-flow";
import type { CompanionState } from "./companion-memory";
import { normalizeStore } from "./migrate";
import { privateStorageKeyId, readPrivateJson, sealPrivateRecord } from "./private-storage";
import { getRedis, readPrivateTextSnapshot, readUserStoreSnapshot, storeKey } from "./redis";
import { visiblePilotTopic } from "./theme-review";
import type { TherapyStore } from "./types";

type SourceKind = "note" | "topic" | "reflection";
type Source = { key: string; kind: SourceKind; id: string; text: string; digest: string };
type Vector = { digest: string; vector: string };
type Index = { version: 1; vectors: Record<string, Vector> };

export type DiarySearchMatches = {
  entries: Map<string, string>;
  topicIds: Set<string>;
  reflectionIds: Set<string>;
};

const semanticKey = (owner: string) => `between:user:${owner}:companion:diary-search-v1`;
const companionKey = (owner: string) => `between:user:${owner}:companion`;
const emptyIndex = (): Index => ({ version: 1, vectors: {} });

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

export function diarySearchSources(store: TherapyStore, reflections: ReflectionThread[]) {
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
    add("topic", topic.id, [...new Set([topic.title, topic.summary, topic.outcome,
      ...topic.review?.slice(-4).map(event => event.text) ?? []])].filter(Boolean).join("\n\n"));
  }
  for (const thread of reflections) {
    if (thread.status === "offered" || thread.status === "declined" ||
        (thread.topicId && !visibleTopics.has(thread.topicId))) continue;
    add("reflection", thread.id, [thread.origin.quote, thread.plan?.confirmed, thread.plan?.proposal,
      ...thread.evidence.map(item => item.quote)].filter(Boolean).join("\n\n"));
  }
  for (const entry of store.entries) {
    if (!dropped.has(entry.id) && entry.body.trim()) {
      add("note", entry.id, [entry.body, entry.reflection?.insight].filter(Boolean).join("\n\n"));
    }
  }
  return documents;
}

function readIndex(key: string, ciphertext: unknown) {
  const index = readPrivateJson<Index>(key, ciphertext);
  return index?.version === 1 ? index : emptyIndex();
}

export async function refreshDiarySearch(owner: string, batches = 1) {
  const redis = getRedis();
  if (!redis || !privateStorageKeyId()) throw new Error("Diary storage unavailable");
  const diary = storeKey(owner);
  const companion = companionKey(owner);
  const key = semanticKey(owner);
  const [snapshot, state, saved] = await Promise.all([
    readUserStoreSnapshot(redis, diary),
    readPrivateTextSnapshot(redis, companion),
    readPrivateTextSnapshot(redis, key),
  ]);
  const store = snapshot.original && normalizeStore(snapshot.original);
  if (!store) return { notes: 0, topics: 0, reflections: 0, remaining: 0, conflict: false };
  const threads = reconcileReflectionTopics(
    readPrivateJson<CompanionState>(companion, state.text)?.reflections, store,
  ) ?? [];
  const sources = diarySearchSources(store, threads);
  const existing = readIndex(key, saved.text);
  const vectors: Index["vectors"] = {};
  const missing = sources.filter(source => {
    const vector = existing.vectors[source.key];
    if (!vector || vector.digest !== source.digest) return true;
    vectors[source.key] = vector;
    return false;
  });
  const batchSize = 12;
  for (let offset = 0; offset < Math.min(missing.length, batches * batchSize); offset += batchSize) {
    const batch = missing.slice(offset, offset + batchSize);
    const encoded = await embedDiaryTexts(batch.map(source => source.text), "passage").catch(error => {
      if (error instanceof Error && error.message === "encoder_unavailable") throw error;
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
    remaining: sources.length - indexed.length, conflict: !committed,
  };
}

function dot(query: Buffer, candidate: string) {
  const bytes = Buffer.from(candidate, "base64");
  if (bytes.length !== query.length || query.length !== diaryEmbeddingDimensions * 4) return -1;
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
): Promise<DiarySearchMatches | undefined> {
  const redis = getRedis();
  if (!redis || !privateStorageKeyId()) return;
  const key = semanticKey(owner);
  const { text } = await readPrivateTextSnapshot(redis, key);
  const index = readIndex(key, text);
  if (!Object.keys(index.vectors).length) return;
  const [vector] = await embedDiaryTexts([query], "query");
  const queryVector = Buffer.from(vector, "base64");
  const ranked = diarySearchSources(store, reflections)
    .map(source => {
      const cached = index.vectors[source.key];
      return { source, score: cached?.digest === source.digest ? dot(queryVector, cached.vector) : -1 };
    })
    .filter(hit => hit.score >= 0.81)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) return;
  const entries = new Map<string, string>();
  const topicIds = new Set<string>();
  const reflectionIds = new Set<string>();
  for (const { source } of ranked) {
    if (source.kind === "note" && entries.size < 3 && !entries.has(source.id)) entries.set(source.id, source.text);
    if (source.kind === "topic" && topicIds.size < 2) topicIds.add(source.id);
    if (source.kind === "reflection" && reflectionIds.size < 2) reflectionIds.add(source.id);
  }
  return { entries, topicIds, reflectionIds };
}
