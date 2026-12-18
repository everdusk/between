import type { SharedMoment } from "./companion-card-work";
import { deliveredSafetyQuestion } from "./companion-safety";

export const betweenStickerIds = {
  here: "AgADs7EAAl8YoEg",
  hooray: "AgADlKwAApAgoUg",
  giggle: "AgADgKoAAlTcoEg",
  heart: "AgADya4AAq4koUg",
} as const;

export type BetweenSticker = keyof typeof betweenStickerIds;
export type SocialSticker = Exclude<BetweenSticker, "here">;

const emojiSegments = new Intl.Segmenter("ru", { granularity: "grapheme" });
const hasEmoji = /\p{Extended_Pictographic}/u;

export function recentlyUsedVisual(recent: readonly { sticker?: BetweenSticker; reply: string }[]) {
  return recent.slice(-2).some(turn => turn.sticker || decorations(turn.reply).length > 0);
}

function decorations(reply: string) {
  if (!hasEmoji.test(reply)) return [];
  const quotes = [...reply.matchAll(/«[^»]*»|“[^”]*”|"[^"\n]*"|`[^`\n]*`/gu)];
  return [...emojiSegments.segment(reply)].filter(part => hasEmoji.test(part.segment) &&
    !quotes.some(quote => part.index >= quote.index && part.index < quote.index + quote[0].length));
}

// Limit decorations on the author's own prose. Keep quoted text and compound emoji intact.
export function spaceReplyEmoji(reply: string, recent: readonly { sticker?: BetweenSticker; reply: string }[]) {
  const symbols = decorations(reply);
  const allow = recentlyUsedVisual(recent) ? 0 : 1;
  if (symbols.length <= allow) return reply;
  let text = reply;
  for (const { index, segment } of symbols.slice(allow).reverse()) {
    let end = index + segment.length;
    // Remove the extra separator the decoration occupied, preserving line breaks.
    if ((index === 0 || /\s/u.test(text[index - 1])) && text[end] === " ") end++;
    let start = index;
    if ((end === text.length || /^[,.!?…\n]/u.test(text.slice(end))) && text[start - 1] === " ") start--;
    // A standalone emoji can be the only separator between sentences.
    const before = text.slice(0, start), after = text.slice(end);
    const boundary = /[\p{Ll}\d»)] $/u.test(before) && /^\p{Lu}/u.test(after);
    text = boundary ? before.trimEnd() + ". " + after : before + after;
  }
  return text.trim() || symbols[0]?.segment || reply;
}

export function chooseSocialSticker(candidate: unknown, recent: readonly { sticker?: BetweenSticker; reply?: string }[], message: string, reply = "", moment?: SharedMoment): SocialSticker | undefined {
  if (moment === "unread" || ((moment === "mixed" || moment === "different_reactions") && candidate !== "heart")) return;
  if (candidate !== "hooray" && candidate !== "giggle" && candidate !== "heart") return;
  if (decorations(reply).length || deliveredSafetyQuestion(reply)) return;
  // A compound question can be unsuitable for binding a yes/no answer but still serious.
  if (/(?:причин\p{L}* (?:\p{L}+ ){0,2}вред|навред\p{L}*|самоубийств\p{L}*|суицид\p{L}*)[^.?!]*\?/iu.test(reply)) return;
  if (recent.slice(-5).some(turn => turn.sticker) || recent.slice(-2).some(turn => decorations(turn.reply ?? "").length > 0)) return;
  if (/(?:без (?:всяких )?стикеров|не (?:надо|нужно|хочу)[^.!?]{0,20}стикер|не (?:шли|присылай|отправляй)[^.!?]{0,20}стикер)/iu.test(message)) return;
  return candidate;
}
