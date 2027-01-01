import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
import { env, InferenceSession, Tensor } from "onnxruntime-web";

export const diaryEmbeddingDimensions = 384;

// One handler invocation owns this closure. The diary lookup precedes card
// ranking and can already have encoded exactly the same single query.
// Never split batches: padding and quantization can change their vectors.
export function turnQueryEncoder(encode = embedDiaryTexts): typeof embedDiaryTexts {
  let last: { text: string; vector: string } | undefined;
  return async (texts, prefix) => {
    if (prefix !== "query" || texts.length !== 1) return encode(texts, prefix);
    const text = texts[0];
    if (last && last.text === text) return [last.vector];
    const result = await encode(texts, prefix);
    if (result.length === 1 && result[0]) last = { text, vector: result[0] };
    return result;
  };
}

const path = join(process.cwd(), ".diary-model");
let encoder: Promise<{ session: InferenceSession; tokenizer: Tokenizer }> | undefined;

async function openEncoder() {
  try {
    const [vocabulary, configuration, model] = await Promise.all([
      readFile(join(path, "tokenizer.json"), "utf8"),
      readFile(join(path, "tokenizer_config.json"), "utf8"),
      readFile(join(path, "model_int8.onnx")),
    ]);
    // The ESM bundle may omit the package's CommonJS entry. Trace the WASM asset explicitly.
    const wasm = join(process.cwd(), "node_modules", "onnxruntime-web", "dist", "ort-wasm-simd-threaded.wasm");
    env.wasm.numThreads = 1;
    env.wasm.wasmBinary = Uint8Array.from(await readFile(wasm));
    const tokenizer = new Tokenizer(JSON.parse(vocabulary), JSON.parse(configuration));
    const session = await InferenceSession.create(model, { executionProviders: ["wasm"] });
    return { tokenizer, session };
  } catch (error) {
    // Initialization only reads static public assets; no diary text has reached the model here.
    console.info("companion_diary_encoder_failed", error instanceof Error ? error.message.slice(0, 320) : "unknown");
    throw new Error("encoder_unavailable");
  }
}

export async function embedDiaryTexts(texts: string[], prefix: "query" | "passage") {
  const { tokenizer, session } = await (encoder ??= openEncoder().catch(error => {
    encoder = undefined;
    throw error;
  }));
  const tokens = texts.map(text => {
    const ids = tokenizer.encode(`${prefix}: ${text}`, { add_special_tokens: true }).ids;
    return ids.length <= 512 ? ids : [...ids.slice(0, 511), ids[ids.length - 1]];
  });
  const width = Math.max(...tokens.map(ids => ids.length));
  const ids = new BigInt64Array(texts.length * width).fill(BigInt(1));
  const mask = new BigInt64Array(ids.length);
  for (const [row, sequence] of tokens.entries()) {
    for (const [column, token] of sequence.entries()) {
      const index = row * width + column;
      ids[index] = BigInt(token);
      mask[index] = BigInt(1);
    }
  }
  const dimensions = [texts.length, width];
  const values = {
    input_ids: new Tensor("int64", ids, dimensions),
    attention_mask: new Tensor("int64", mask, dimensions),
    token_type_ids: new Tensor("int64", new BigInt64Array(ids.length), dimensions),
  };
  const inputs = Object.fromEntries(session.inputNames.map(name => [name, values[name as keyof typeof values]]));
  try {
    const outputs = await session.run(inputs, ["last_hidden_state"]);
    const hidden = outputs.last_hidden_state;
    try {
      const result = hidden.data as Float32Array;
      if (hidden.dims[2] !== diaryEmbeddingDimensions) throw new Error("Unexpected diary embedding size");
      return tokens.map((sequence, row) => {
        const vector = new Float32Array(diaryEmbeddingDimensions);
        for (let column = 0; column < sequence.length; column++) {
          const offset = (row * width + column) * diaryEmbeddingDimensions;
          for (let i = 0; i < vector.length; i++) vector[i] += result[offset + i];
        }
        const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
        if (!norm || !Number.isFinite(norm)) throw new Error("Invalid diary embedding");
        for (let i = 0; i < vector.length; i++) vector[i] /= norm;
        return Buffer.from(vector.buffer).toString("base64");
      });
    } finally {
      hidden.dispose();
    }
  } finally {
    Object.values(values).forEach(tensor => tensor.dispose());
  }
}
