const requirements = { data_collection: "deny", require_parameters: true } as const;

const routes = new Map<string, readonly string[]>([
  ["gpt-6-luna", ["azure", "google-vertex/global"]],
  // Azure is the only listed Luna Pro provider that does not retain prompts.
  ["gpt-6-luna-pro", ["azure"]],
]);

export function companionProviderFor(model: string) {
  const order = routes.get(model.replace(/^openai\//u, ""));
  if (!order) return requirements;
  return { ...requirements, order, only: order, allow_fallbacks: false };
}
