const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const root = path.resolve(__dirname, "../..");
process.chdir(root);
const cases = require("./search-cases.cjs");
const catalog = require("../../src/lib/companion-card-protocols.json");
const samples = require("../../src/lib/companion-search-paraphrases.json");
const inputs = new Set(cases.map(item => item.text.trim().toLowerCase()));
assert.ok(Object.values(samples).flat().every(line => !inputs.has(line.trim().toLowerCase())));
const index = new Set(require("../../.diary-model/card-index.json").map(([id]) => id));

require.extensions[".ts"] = (mod, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  mod._compile(outputText, filename);
};
const { rankCardIds, semanticCardScores } = require("../../src/lib/companion-card-search");

assert.deepEqual([0, 1, 2].map(n => cases.filter(c => c.spans.length === n).length), [24, 72, 24]);
for (const key of ["id", "text"]) assert.equal(new Set(cases.map(c => c[key])).size, 120);
for (const { spans } of cases) {
  const ids = spans.flatMap(s => s.ids);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(index.has(id) && catalog[id], id);
}

function positions(ranking, spans) {
  return spans.map(({ ids }) => {
    const i = ranking.findIndex(id => ids.includes(id));
    return i < 0 ? null : i + 1;
  });
}
async function rank(text) {
  const scores = await semanticCardScores(text);
  assert.ok(scores.whole.size, "Нет локальных оценок семантики");
  return rankCardIds(text, "", new Set(), scores);
}
async function inspect({ id, text, spans }) {
  const ranking = await rank(text);
  assert.ok(ranking.length >= 24);
  const joint = positions(ranking, spans);
  if (spans.length !== 2) return { id, joint, top7: ranking.slice(0, 7) };
  // Give the first span the odd slot. No duplicate IDs or additional slots.
  const a = await rank(spans[0].text);
  const b = await rank(spans[1].text);
  const merged = [...new Set(a.flatMap((card, i) => [card, b[i]]).filter(Boolean))];
  return { id, joint, merged: positions(merged, spans), top7: ranking.slice(0, 7), merged7: merged.slice(0, 7) };
}

async function run() {
  const rows = [];
  for (const item of cases) rows.push(await inspect(item));
  const positive = rows.filter(r => r.joint.length);
  const doubles = rows.filter(r => r.merged);
  const hit = k => p => p !== null && p <= k;
  const any = k => positive.filter(r => r.joint.some(hit(k))).length;
  const both = key => doubles.filter(r => r[key].every(hit(7))).length;
  const summary = {
    positive: positive.length, anyAt1: any(1), anyAt7: any(7), anyAt24: any(24),
    target87Met: any(7) >= 87,
    double: doubles.length, bothAt7: both("joint"), bothMergedAt7: both("merged"),
    noMethod: rows.length - positive.length, imposedMethods: null,
  };
  // Only an independent audit of delivered text can supply usage evidence.
  const file = process.argv.slice(2).find(arg => arg !== "--summary");
  if (file) {
    const audit = JSON.parse(fs.readFileSync(file, "utf8"));
    const negative = rows.filter(r => !r.joint.length);
    assert.deepEqual(Object.keys(audit).sort(), negative.map(r => r.id).sort());
    for (const { id } of negative) {
      assert.equal(typeof audit[id].imposed, "boolean", id);
      assert.ok(typeof audit[id].evidence === "string" && audit[id].evidence.trim(), id);
    }
    summary.imposedMethods = negative.filter(r => audit[r.id].imposed).length;
  }
  console.log(JSON.stringify(process.argv.includes("--summary") ? summary : { summary, rows }, null, 2));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
