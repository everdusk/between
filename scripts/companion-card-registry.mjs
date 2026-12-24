// Node 24. Input is the verified document inventory of the owner's AI Tunnel KB.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { reviewDirection } from "../src/lib/companion-card-policy.ts";
import { dialogueCards } from "../src/lib/companion-dialogue-cards.ts";
import { practices, practiceTitles } from "../src/lib/companion-practices.ts";
import { companionFlowCard, companionFlows } from "../src/lib/companion-flow-catalog.ts";

const [ragDirectory, output] = process.argv.slice(2);
if (!ragDirectory || !output) throw new Error("Usage: node scripts/companion-card-registry.mjs <verified-rag-directory> <rows.json>");

async function markdownCards(directory) {
  const cards = new Map();
  for (const filename of await readdir(directory)) {
    if (!filename.endsWith(".md")) continue;
    const id = filename.slice(0, -3);
    const raw = (await readFile(join(directory, filename), "utf8")).trim();
    const [heading, ...paragraphs] = raw.split(/\r?\n\s*\r?\n/);
    if (!heading.startsWith("# ")) throw new Error("Missing title in " + filename);
    const card = { title: heading.slice(2), raw, guidance: "", when: "", example: "", stop: "", source: "" };
    for (const p of paragraphs) {
      const fields = { "Когда пригодится": "when", "Как ответить": "guidance", "Возможная реплика": "example",
        "Когда остановиться": "stop", "Источник подхода": "source", "Источник для разработки": "source" };
      const m = p.match(/^(Когда пригодится|Как ответить|Возможная реплика|Когда остановиться|Источник подхода|Источник для разработки)[.:]\s+([\s\S]+)$/u);
      const key = m ? fields[m[1]] : "guidance";
      card[key] = [card[key], m ? m[2] : p].filter(Boolean).join("\n\n");
    }
    cards.set(id, card);
  }
  return cards;
}

const rag = await markdownCards(ragDirectory);
const books = await markdownCards(fileURLToPath(new URL("../knowledge/companion/books/", import.meta.url)));
const editorial = await markdownCards(fileURLToPath(new URL("../knowledge/companion/editorial/", import.meta.url)));
const code = new Map([...practices.map(p => ({ id: p.id, title: practiceTitles[p.id], when: p.when, text: p.guidance, source: p.source })),
  ...dialogueCards, ...companionFlows.map(companionFlowCard)].map(({ id, title, when, text, source, stop }) => {
    const [guidance, example = ""] = text.split(/\n\nВозможная реплика[.:]\s+/u);
    return [id, { title, when, guidance, example, source, stop }];
  }));
const normalize = s => (s ?? "").replace(/\s+/gu, " ").trim();
const columns = ["Карточка", "Где доступна", "Когда пригодится", "Как ответить", "Пример реплики", "Когда остановиться", "Источник подхода", "ID", "Отличающаяся версия в RAG"];
const protocols = JSON.parse(await readFile(new URL("../src/lib/companion-card-protocols.json", import.meta.url), "utf8"));
const samples = JSON.parse(await readFile(new URL("../src/lib/companion-search-examples.json", import.meta.url), "utf8"));
const variants = JSON.parse(await readFile(new URL("../src/lib/companion-search-paraphrases.json", import.meta.url), "utf8"));
const modes = { thread: "Линия в работе", guided: "Пошаговое упражнение", moment: "Поддержка в одном обмене" };
columns.push("Формат работы", "Что прояснить", "Когда направление можно завершить", "Первый отклик", "Пример слов пользователя для поиска", "Проверка результата", "Слова для уточнения темы", "Варианты для локального поиска");
const rows = [];
for (const id of new Set([...rag.keys(), ...books.keys(), ...editorial.keys(), ...code.keys()])) {
  const indexed = rag.get(id);
  const runtime = code.get(id);
  const primary = runtime ?? editorial.get(id) ?? books.get(id) ?? indexed;
  const location = runtime ? (indexed ? "Код и RAG" : "Только код") : (indexed ? "RAG" : "Подготовлена для RAG");
  const differs = indexed && ["title", "when", "guidance", "example", "stop", "source"]
    .some(k => normalize(primary[k]) !== normalize(indexed[k]));
  const protocol = protocols[id];
  const condition = [primary.when, protocol?.verifyWhen && "При проверке. " + protocol.verifyWhen,
    protocol?.startWhen && "Для начала работы. " + protocol.startWhen].filter(Boolean).join("\n\n");
  rows.push([primary.title, location, condition, primary.guidance, primary.example ?? "", primary.stop ?? "",
    primary.source, id, differs ? indexed.raw : "", modes[protocol?.mode] ?? (id.startsWith("brief-") ? "Короткая практика КПТ" : ""),
    protocol?.clarify ?? "", protocol?.finish ?? "", protocol?.opening ?? "", samples[id] ?? "",
    protocol?.review ?? (protocol?.mode === "thread" ? reviewDirection : ""), protocol?.contextTerms ?? "", variants[id]?.join("\n") ?? ""]);
}
rows.sort((a, b) => a[0].localeCompare(b[0], "ru") || a[7].localeCompare(b[7]));
await writeFile(output, JSON.stringify([columns, ...rows], null, 2) + "\n");
console.log(`${rows.length} distinct cards; ${rag.size} indexed; ${code.size} bundled`);
