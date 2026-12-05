export const betweenStickerIds = {
  here: "AgADs7EAAl8YoEg",
  hooray: "AgADlKwAApAgoUg",
  giggle: "AgADgKoAAlTcoEg",
  heart: "AgADya4AAq4koUg",
} as const;

export type BetweenSticker = keyof typeof betweenStickerIds;
export type SocialSticker = Exclude<BetweenSticker, "here">;

export function chooseSocialSticker(candidate: unknown, recent: readonly { sticker?: BetweenSticker }[], message: string): SocialSticker | undefined {
  if (candidate !== "hooray" && candidate !== "giggle" && candidate !== "heart") return;
  if (recent.slice(-5).some(turn => turn.sticker)) return;
  if (/(?:без (?:всяких )?стикеров|не (?:надо|нужно|хочу)[^.!?]{0,20}стикер|не (?:шли|присылай|отправляй)[^.!?]{0,20}стикер)/iu.test(message)) return;
  return candidate;
}
