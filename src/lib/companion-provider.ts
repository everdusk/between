const requirements = { data_collection: "deny", require_parameters: true } as const;

const routes = new Map<string, readonly string[]>([
  ["gpt-6-luna", ["azure", "google-vertex/global"]],
  // Azure is the only listed Luna Pro provider that does not retain prompts.
  ["gpt-6-luna-pro", ["azure"]],
]);

export function companionProviderFor(model: string, stage?: "card_plan") {
  const id = model.replace(/^openai\//u, "");
  const only = routes.get(id);
  if (!only) return requirements;
  // Change priority for the planner only. Never widen the model's allowlist.
  const order = stage === "card_plan" && id === "gpt-6-luna"
    ? ["google-vertex/global", "azure"]
    : only;
  return { ...requirements, order, only, allow_fallbacks: false };
}
