import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

if (process.env.VERCEL === "1" || process.argv.includes("--download")) {
  const directory = join(process.cwd(), ".diary-model");
  const revision = "761b726dd34fb83930e26aab4e9ac3899aa1fa78";
  const base = `https://huggingface.co/Xenova/multilingual-e5-small/resolve/${revision}/`;
  const weightsHash = "4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c";
  await mkdir(directory, { recursive: true });

  async function download(path, filename, checksum) {
    const destination = join(directory, filename);
    async function valid(file) {
      if (!(await stat(file).catch(() => undefined))?.size) return false;
      if (!checksum) return true;
      const digest = createHash("sha256");
      for await (const chunk of createReadStream(file)) digest.update(chunk);
      return digest.digest("hex") === checksum;
    }
    if (await valid(destination)) return;
    const temporary = destination + ".download";
    try {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(90_000) });
      if (!response.ok || !response.body) throw new Error(`Model download failed (${filename}): ${response.status}`);
      await pipeline(response.body, createWriteStream(temporary));
      if (!(await valid(temporary))) throw new Error(`Unexpected model asset: ${filename}`);
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  await Promise.all([
    download("tokenizer.json", "tokenizer.json"),
    download("tokenizer_config.json", "tokenizer_config.json"),
    download("onnx/model_int8.onnx", "model_int8.onnx", weightsHash),
  ]);
  console.log("Bundled multilingual-e5-small INT8 for the diary search pilot");
  await import("./index-companion-cards.mjs");
}
