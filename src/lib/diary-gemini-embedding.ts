export const diaryGeminiDimensions = 768;

export async function embedDiaryGemini(
  texts: string[],
  kind: "query" | "passage",
  apiKey: string,
  request = fetch,
) {
  const response = await request("https://api.aitunnel.ru/v1/embeddings", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "gemini-embedding-2",
      input: texts.map(text => kind === "query" ? "task: search result | query: " + text : "title: none | text: " + text),
      dimensions: diaryGeminiDimensions,
      provider: { data_collection: "deny", require_parameters: true },
    }),
    signal: AbortSignal.timeout(kind === "query" ? 1600 : 20_000),
    cache: "no-store",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("diary_gemini_http_" + response.status);
  }
  const result = await response.json() as {
    data?: { index: number; embedding: number[] }[];
    usage?: { total_tokens?: number; cost_rub?: number };
  };
  if (result.data?.length !== texts.length) throw new Error("diary_gemini_count");
  const encoded = result.data.slice().sort((a, b) => a.index - b.index).map(({ index, embedding }, position) => {
    if (index !== position || embedding?.length !== diaryGeminiDimensions || !embedding.every(Number.isFinite)) {
      throw new Error("diary_gemini_vector");
    }
    const norm = Math.hypot(...embedding);
    if (!norm || !Number.isFinite(norm)) throw new Error("diary_gemini_norm");
    return Buffer.from(Float32Array.from(embedding, value => value / norm).buffer).toString("base64");
  });
  return { encoded, usage: result.usage };
}
