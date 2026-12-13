// Only public methods and synthetic examples are indexed. No user data at build time.
import { readFile, writeFile, rename } from "node:fs/promises";
import { embedDiaryTexts } from "../src/lib/diary-embedding.ts";

const read = async name => JSON.parse(await readFile(new URL("../src/lib/" + name, import.meta.url), "utf8"));
const protocols = await read("companion-card-protocols.json");
const examples = await read("companion-search-examples.json");
const rows = [];
for (const [id, card] of Object.entries(protocols)) {
  if (card.mode === "guided") continue;
  if (!examples[id]) throw new Error("Missing card search example: " + id);
  rows.push({ id, text: examples[id] }, { id, text: card.title + ". " + card.when });
}
const index = [];
// Sort by length to reduce padding in batches on the CPU.
rows.sort((a, b) => a.text.length - b.text.length);
for (let start = 0; start < rows.length; start += 8) {
  const batch = rows.slice(start, start + 8);
  const vectors = await embedDiaryTexts(batch.map(row => row.text), "passage");
  batch.forEach(({ id }, i) => index.push([id, vectors[i]]));
}
const file = ".diary-model/card-index.json";
await writeFile(file + ".tmp", JSON.stringify(index));
await rename(file + ".tmp", file);
console.log("Indexed companion passages:", index.length);
