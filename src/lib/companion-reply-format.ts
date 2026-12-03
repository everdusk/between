const string = { type: "string" };
const nullableString = { type: ["string", "null"] };

function object(properties: Record<string, object>, nullable = false) {
  return {
    type: nullable ? ["object", "null"] : "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const mergeWitness = object({ topicId: string, entryId: string, quote: string });

export const companionReplyFormat = {
  type: "json_schema",
  json_schema: {
    name: "companion_reply",
    strict: true,
    schema: object({
      reply: { type: "string", description: "Готовая реплика пользователю обычным русским языком. Без служебных данных." },
      usedCards: { type: "array", items: string },
      noCardReason: { type: ["string", "null"], enum: ["support", "not_applicable", null] },
      notes: {
        type: "array",
        items: object({
          quote: string,
          detail: string,
          kind: { type: "string", enum: ["situation", "development", "progress"] },
          title: nullableString,
          topicId: nullableString,
          beforeId: nullableString,
          feeling: nullableString,
          feelingQuote: nullableString,
          question: nullableString,
        }),
      },
      followUp: string,
      discussionTopicId: {
        ...nullableString,
        description: "Пустая строка сохраняет текущую тему. ID выбирает активную тему. Null закрывает тему по просьбе пользователя.",
      },
      reflectionUpdate: object({
        action: { type: "string", enum: ["offer", "begin", "step", "pause", "finish"] },
        id: nullableString,
        flowId: nullableString,
        step: nullableString,
        quote: nullableString,
        resultKind: { type: ["string", "null"], enum: ["plan", "outcome", null] },
      }, true),
      progressAnswer: object({
        id: string,
        success: string,
        change: string,
        evidence: { type: "array", items: object({ messageId: { type: "integer" }, quote: string, hypothesis: nullableString }) },
      }, true),
      topicMerge: object({
        relation: { type: "string", enum: ["same_pattern"] },
        confidence: { type: "number" },
        signal: string,
        left: mergeWitness,
        right: mergeWitness,
      }, true),
      personalUpdates: { type: "array", items: object({ kind: string, key: string, quote: string, remove: { type: "boolean" } }) },
      recallTags: object({
        user: { type: "array", items: string },
        assistant: { type: "array", items: string },
        hypothesis: object({ tag: string, quote: string }, true),
      }, true),
      gender: { type: ["string", "null"], enum: ["feminine", "masculine", null] },
      genderQuote: nullableString,
    }),
  },
} as const;
