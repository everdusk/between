// Run from the repository root. No network credentials or production data required.
const { readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.resolve(root, "src", id.slice(2)) : id, ...args);
};
require.extensions[".ts"] = (mod, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  mod._compile(outputText, filename);
};
const library = path.join(root, "src", "lib");
for (const name of readdirSync(library).sort()) {
  if (/^(companion.*|telegram-typing)\.test\.ts$/.test(name)) require(path.join(library, name));
}
