import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { diaryEmbeddingDimensions, embedDiaryTexts } from "./diary-embedding";
import { diaryTerms } from "./diary-search-terms";
import protocols from "./companion-card-protocols.json";
import variants from "./companion-search-paraphrases.json";
import examples from "./companion-search-examples.json";

type Passage = { id: string; vector: Float32Array; norm: number };
let index: Promise<Passage[]> | undefined;

async function loadPassages() {
  const data = await readFile(join(process.cwd(), ".diary-model", "card-index.json"), "utf8");
  const rows: [string, string][] = JSON.parse(data);
  return rows.map(([id, encoded]) => {
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length !== diaryEmbeddingDimensions * 4) throw new Error("Invalid card index");
    const vector = new Float32Array(bytes.buffer, bytes.byteOffset, diaryEmbeddingDimensions);
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (!norm || !Number.isFinite(norm)) throw new Error("Invalid card centroid");
    return { id, vector, norm };
  });
}

// Keep only the public index in memory. A user's query never leaves this process.
type CardScores = {
  whole: Map<string, number>;
  parts: { text: string; scores: Map<string, number> }[];
  norms?: ReadonlyMap<string, number>;
};

export async function semanticCardScores(text: string, encodeLocal = embedDiaryTexts): Promise<CardScores> {
  const fallback = { whole: new Map<string, number>(), parts: [] };
  try {
    const passages = await (index ??= loadPassages().catch(() => []));
    if (!passages.length || !text.trim()) return fallback;
    // Keep short replies and long stories on the full-message path. At
    // most two substantive sentences compete for extra retrieval slots.
    const sentences = text.length <= 640 ? text.split(/(?<=[.!?…])\s+|\n+/u)
      .map(s => s.trim()).filter(s => s.split(/\s+/).length >= 4) : [];
    const parts = sentences.length === 2 ? sentences : [];
    const vectors = await encodeLocal([text, ...parts], "query");
    const scores = vectors.map(encoded => {
      const bytes = Buffer.from(encoded, "base64");
      const query = new Float32Array(bytes.buffer, bytes.byteOffset, diaryEmbeddingDimensions);
      const result = new Map<string, number>();
      for (const { id, vector } of passages) {
        let similarity = 0;
        for (let i = 0; i < query.length; i++) similarity += vector[i] * query[i];
        result.set(id, Math.max(result.get(id) ?? 0, similarity));
      }
      return result;
    });
    const norms = new Map(passages.map(({ id, norm }) => [id, norm]));
    return { whole: scores[0], parts: parts.map((text, i) => ({ text, scores: scores[i + 1] })), norms };
  } catch {
    console.info("companion_card_search", { fallback: "lexical" });
    return fallback;
  }
}

// A lexical cue for retrieval only. Two different emotion words can refer to
// different people or events. The planner still sees the complete message.
const feelingGroups = [
  "рад рада радость радуюсь радовалась обрадовалась счастлива счастье весело смешно смеюсь восторг горжусь гордость доволен довольна облегчение легче полегчало приятно улыбаюсь",
  "стыдно стыд неловко стесняюсь",
  "обидно обида больно боль задело",
  "грустно грусть тоска тоскую скучаю плачу реву грущу одиноко",
  "злость злюсь бешусь сержусь разозлилась бесит раздражает",
  "страшно боюсь страх тревожно тревога тревожусь ужас волнительно",
  "зависть завидую",
  "вина виновата",
].map(diaryTerms);

function pairedFeelings(text: string) {
  const words = diaryTerms(text.replace(/«[^»]*»|"[^"]*"|(?<!\p{L})(?:не|ни)\s+\p{L}+/giu, " "));
  const groups = feelingGroups.filter(group => [...group].some(word => words.has(word)));
  return groups.length > 1 ? groups : [];
}

// A pair such as «прямо сейчас» can carry meaning even if neither word
// survives the diary stop list. Keep only adjacent pairs inside one field.
function omittedPairs(text: string) {
  const pairs = new Set<string>();
  const words = text.toLowerCase().replace(/ё/gu, "е");
  for (const [, left, right] of words.matchAll(/(?<!\p{L})(?=([а-яa-z]{3,})\s+([а-яa-z]{3,})(?!\p{L}))/gu)) {
    const pair = left + " " + right;
    if (!diaryTerms(pair).size) pairs.add(pair);
  }
  return pairs;
}

function buildCorpus(expanded: boolean) {
  const corpus = Object.entries(protocols).flatMap(([id, card]) => {
    if (card.mode === "guided" || !("when" in card) || !card.when) return [];
    const example = examples[id as keyof typeof examples];
    const feelings = pairedFeelings([card.title, example].join(" "));
    const context = "contextTerms" in card ? diaryTerms(card.contextTerms) : undefined;
    const fields = [card.title, card.when, example, card.clarify];
    if (expanded) fields.push(...variants[id as keyof typeof variants]);
    const terms = new Map<string, number>();
    for (const field of fields) {
      for (const word of diaryTerms(field)) terms.set(word, (terms.get(word) ?? 0) + 1);
      if (expanded) for (const pair of omittedPairs(field)) terms.set(pair, 1);
    }
    return [{ id, terms, feelings, context }];
  });
  const pairWeight = Math.log(corpus.length / Math.max(1, corpus.filter(card => card.feelings.length).length));
  const frequency = new Map<string, number>();
  for (const card of corpus) {
    for (const word of card.terms.keys()) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  // Repeated support in different fields counts more than a detail in
  // a single paraphrase. Repeating a word within a field has no effect.
  for (const { terms } of corpus) {
    for (const [word, count] of terms) {
      const support = !expanded ? 1 : word.includes(" ") ? 0.5 : Math.log1p(count);
      terms.set(word, support * Math.log(corpus.length / frequency.get(word)!));
    }
  }
  return { corpus, pairWeight };
}

// Without semantic evidence, incidental words in generated paraphrases
// carry too much weight. Use only the curated card and original example.
const curated = buildCorpus(false);
const expanded = buildCorpus(true);

export function rankCardIds(text: string, previous: string, active: Set<string>, scores?: CardScores | Map<string, number>) {
  const semantic: CardScores | undefined = scores instanceof Map ? { whole: scores, parts: [] } : scores;
  const full = rankPassage(text, previous, active, semantic?.whole, semantic?.norms);
  if (!semantic?.parts.length) return full;
  // Preserve the strongest whole-message candidates. A sentence may
  // promote a card, never bypass its context gate or evict an active thread.
  const partIds = semantic.parts.flatMap(p => rankPassage(p.text, "", new Set<string>(), p.scores, semantic.norms).slice(0, 2));
  const leading = full.slice(0, 7).filter((id, rank) => rank < 3 || active.has(id));
  return [...new Set([...leading, ...partIds, ...full])];
}

function rankPassage(text: string, previous: string, active: Set<string>, semantic = new Map<string, number>(), norms?: ReadonlyMap<string, number>) {
  const { corpus, pairWeight } = semantic.size ? expanded : curated;
  const current = diaryTerms(text);
  const prior = diaryTerms(previous);
  const feelings = pairedFeelings(text);
  // Relative ranks avoid a model-specific cosine cutoff.
  // Sensitive topics need a domain cue or established continuity, not just
  // a generic similarity to distress. This is separate from safety routing.
  const eligible = corpus.filter(({ id, context }) => !context || active.has(id) ||
    [...context].some(term => current.has(term) || prior.has(term)));
  const ids = new Set(eligible.map(row => row.id));
  // The index stores means of unit vectors. Dot product rewards agreement
  // across examples, cosine lets more diverse examples compete. Fuse their
  // ranks after context filtering, with the original total semantic weight.
  const neighbors = [...semantic].filter(([id]) => ids.has(id));
  const meaning = new Map<string, number>();
  function addRanks(entries: [string, number][], weight: number) {
    entries.sort((a, b) => b[1] - a[1]).forEach(([id], rank) => {
      meaning.set(id, (meaning.get(id) ?? 0) + weight / (1 + rank / 5));
    });
  }
  if (norms) addRanks(neighbors.map(([id, value]) => [id, value / (norms.get(id) ?? 1)]), 5);
  addRanks(neighbors, norms ? 5 : 10);
  const query = semantic.size ? new Set([...current, ...omittedPairs(text)]) : current;
  return eligible.map(({ id, terms, feelings: cardFeelings }) => {
    let lexical = 0;
    for (const word of query) lexical += terms.get(word) ?? 0;
    for (const word of prior) if (!current.has(word)) lexical += 0.3 * (terms.get(word) ?? 0);
    // Count the shared structure once, then each matching family once.
    const shared = cardFeelings.filter(group => feelings.includes(group)).length;
    if (shared) lexical += (1 + shared) * pairWeight;
    const continuity = active.has(id) ? (current.size <= 3 ? 10 : 4) : 0;
    return { id, score: lexical + (meaning.get(id) ?? 0) + continuity };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score).map(row => row.id);
}
