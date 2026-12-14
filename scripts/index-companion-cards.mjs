// Only public methods and synthetic examples are indexed. No user data at build time.
import { readFile, writeFile, rename } from "node:fs/promises";
import { embedDiaryTexts } from "../src/lib/diary-embedding.ts";

const read = async name => JSON.parse(await readFile(new URL("../src/lib/" + name, import.meta.url), "utf8"));
const protocols = await read("companion-card-protocols.json");
const examples = await read("companion-search-examples.json");
const variants = await read("companion-search-paraphrases.json");
const rows = [];
for (const [id, card] of Object.entries(protocols)) {
  if (card.mode === "guided") continue;
  if (!examples[id]) throw new Error("Missing card search example: " + id);
  const phrases = variants[id];
  if (!Array.isArray(phrases) || phrases.length !== 4 || new Set(phrases).size !== phrases.length ||
      phrases.some(s => typeof s !== "string" || !s.trim())) throw new Error("Invalid search variants: " + id);
  rows.push(...phrases.map(text => ({ id, text })));
  rows.push({ id, text: examples[id] }, { id, text: card.title + ". " + card.when });
}
const passages = new Map();
// Sort by length to reduce padding in batches on the CPU.
rows.sort((a, b) => a.text.length - b.text.length);
for (let start = 0; start < rows.length; start += 8) {
  const batch = rows.slice(start, start + 8);
  const vectors = await embedDiaryTexts(batch.map(row => row.text), "passage");
  batch.forEach(({ id }, i) => {
    const bytes = Buffer.from(vectors[i], "base64");
    const vector = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    if (!passages.has(id)) passages.set(id, new Float32Array(vector.length));
    const sum = passages.get(id);
    for (let j = 0; j < vector.length; j++) sum[j] += vector[j];
  });
}
// The dot product with the mean equals the mean score across all passages.
const index = [...passages].map(([id, sum]) => {
  const count = variants[id].length + 2;
  for (let j = 0; j < sum.length; j++) sum[j] /= count;
  return [id, Buffer.from(sum.buffer).toString("base64")];
});
const file = ".diary-model/card-index.json";
await writeFile(file + ".tmp", JSON.stringify(index));
await rename(file + ".tmp", file);
console.log("Indexed companion cards:", index.length);
