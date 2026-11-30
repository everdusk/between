import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { practices, practiceTitles } from "../src/lib/companion-practices";
import { dialogueCards } from "../src/lib/companion-dialogue-cards";

async function main() {
  const directory = process.argv[2];
  if (!directory)
    throw new Error("Pass the output directory for practice Markdown files");
  await mkdir(directory, { recursive: true });
  const bundled = [...practices.map(p => ({
    id: p.id, title: practiceTitles[p.id], when: p.when, text: p.guidance, source: p.source,
  })), ...dialogueCards];
  for (const practice of bundled) {
    const title = practice.title;
    if (!title) throw new Error("Missing practice title: " + practice.id);
    const body = [
      "# " + title,
      "Когда пригодится. " + practice.when,
      practice.text,
      "Источник подхода: " + practice.source,
    ];
    await writeFile(
      join(directory, practice.id + ".md"),
      body.join("\n\n") + "\n",
      "utf8",
    );
  }
  const exported = new Set(bundled.map(card => card.id + ".md"));
  for (const collection of ["books", "editorial"]) {
    const source = join(__dirname, "../knowledge/companion", collection);
    const files = (await readdir(source)).filter(name => /^[a-z][a-z0-9-]*\.md$/.test(name));
    for (const name of files) {
      await copyFile(join(source, name), join(directory, name));
      exported.add(name);
    }
  }
  console.log(exported.size + " practice files exported");
}

void main();
