import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { diaryEmbeddingDimensions, embedDiaryTexts } from "./diary-embedding";
import { diaryTerms } from "./diary-search-terms";
import protocols from "./companion-card-protocols.json";
import examples from "./companion-search-examples.json";

type Passage = { id: string; vector: Float32Array };
let index: Promise<Passage[]> | undefined;

async function loadPassages() {
  const data = await readFile(join(process.cwd(), ".diary-model", "card-index.json"), "utf8");
  const rows: [string, string][] = JSON.parse(data);
  return rows.map(([id, encoded]) => {
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length !== diaryEmbeddingDimensions * 4) throw new Error("Invalid card index");
    return { id, vector: new Float32Array(bytes.buffer, bytes.byteOffset, diaryEmbeddingDimensions) };
  });
}

// Keep only the public index in memory. A user's query never leaves this process.
export async function semanticCardScores(text: string) {
  const scores = new Map<string, number>();
  try {
    const passages = await (index ??= loadPassages().catch(() => []));
    if (!passages.length || !text.trim()) return scores;
    const [encoded] = await embedDiaryTexts([text], "query");
    const bytes = Buffer.from(encoded, "base64");
    const query = new Float32Array(bytes.buffer, bytes.byteOffset, diaryEmbeddingDimensions);
    for (const { id, vector } of passages) {
      let similarity = 0;
      for (let i = 0; i < query.length; i++) similarity += vector[i] * query[i];
      scores.set(id, Math.max(scores.get(id) ?? 0, similarity));
    }
  } catch {
    // The local encoder is optional on development machines and on cold-start failures.
    console.info("companion_card_search", { fallback: "lexical" });
  }
  return scores;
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

const corpus = Object.entries(protocols).flatMap(([id, card]) => {
  if (card.mode === "guided" || !("when" in card) || !card.when) return [];
  const example = examples[id as keyof typeof examples];
  const feelings = pairedFeelings([card.title, example].join(" "));
  const context = "contextTerms" in card ? diaryTerms(card.contextTerms) : undefined;
  return [{ id, terms: diaryTerms([card.title, card.when, example, card.clarify].join(" ")), feelings, context }];
});
const pairWeight = Math.log(corpus.length / Math.max(1, corpus.filter(card => card.feelings.length).length));
const frequency = new Map<string, number>();
for (const card of corpus) {
  for (const word of card.terms) frequency.set(word, (frequency.get(word) ?? 0) + 1);
}

export function rankCardIds(text: string, previous: string, active: Set<string>, semantic = new Map<string, number>()) {
  const current = diaryTerms(text);
  const prior = diaryTerms(previous);
  const feelings = pairedFeelings(text);
  // Only rank the two passages of a card once. Relative ranks avoid a model-specific cosine cutoff.
  // Sensitive topics need a domain cue or established continuity, not just
  // a generic similarity to distress. This is separate from safety routing.
  const eligible = corpus.filter(({ id, context }) => !context || active.has(id) ||
    [...context].some(term => current.has(term) || prior.has(term)));
  const ids = new Set(eligible.map(row => row.id));
  const neighbors = [...semantic].filter(([id]) => ids.has(id)).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const semanticRank = new Map(neighbors.map((id, rank) => [id, rank]));
  return eligible.map(({ id, terms, feelings: cardFeelings }) => {
    let lexical = 0;
    for (const word of terms) {
      const weight = current.has(word) ? 1 : prior.has(word) ? 0.3 : 0;
      if (weight) lexical += weight * Math.log(corpus.length / frequency.get(word)!);
    }
    // Count the shared structure once, then each matching family once.
    const shared = cardFeelings.filter(group => feelings.includes(group)).length;
    if (shared) lexical += (1 + shared) * pairWeight;
    const rank = semanticRank.get(id);
    const meaning = rank === undefined ? 0 : 10 / (1 + rank / 5);
    const continuity = active.has(id) ? (current.size <= 3 ? 10 : 4) : 0;
    return { id, score: lexical + meaning + continuity };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score).map(row => row.id);
}
