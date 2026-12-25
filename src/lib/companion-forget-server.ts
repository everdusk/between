import { getRedis, journalCacheId, readPrivateTextSnapshot, storeKey as journalStoreKey } from "./redis";
import { privateHashFieldKey, readPrivateJson, sealPrivateRecord } from "./private-storage";
import { resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { maxStorageId } from "./web-account";
import { companionStateKey, maxCompanionKey } from "./bot-inbox";
import { telegramCall, telegramRequest } from "./telegram-bot";
import { clearGeneratedBriefCache } from "./erase-account";
import { normalizeStore } from "./migrate";
import { emptyStore, type TherapyStore } from "./types";
import { readCompanionAsked, type CompanionState } from "./companion-memory";
import { forgetExchange, type ExchangeEffects } from "./companion-forget";
import { diaryGeminiSearchKey, diarySearchKey } from "./diary-search-keys";
import type { CompanionReplyTarget } from "./companion-reply";

type Plan = { ids: number[]; needsReview: boolean; missingReply: boolean; clearBriefs: boolean; sent?: boolean };
export async function handleForget(userId: number, commandId: number, target?: CompanionReplyTarget, maxSay?: (text: string) => Promise<void>) {
  const say = maxSay ?? (async (text: string) => {
    if (!await telegramRequest("sendMessage", { chat_id: userId, text })) throw new Error("forget reply delivery failed");
  });
  const redis = getRedis();
  if (!redis) throw new Error("forget storage unavailable");
  const owner = await (maxSay ? resolveMaxJournalId(userId) : resolveJournalId(userId));
  const channelOwner = maxSay ? maxStorageId(userId) : owner;
  const epoch = await journalCacheId(channelOwner);
  const key = maxSay ? maxCompanionKey(userId) : companionStateKey(owner);
  const index = key + ":exchanges:" + epoch + ":" + userId;
  const receipt = key + ":forget:" + epoch + ":" + commandId;
  const storeKey = journalStoreKey(owner);
  const askedKey = key + ":asked";
  const lock = key + ":lock", lease = crypto.randomUUID();
  if (!await redis.set(lock, lease, { nx: true, ex: 60 })) throw new Error("companion busy");
  try {
    let plan = readPrivateJson<Plan>(receipt, await redis.get(receipt));
    if (plan?.sent) return;
    if (!plan) {
      if (!target) { await say("Нажми «Ответить» на своё сообщение или ответ компаньона и напиши «забудь»."); return; }
      if (await redis.hexists(index, "forgot:" + target.messageId)) { await say("Этот обмен уже удалён из памяти."); return; }
      const id = target.author === "user"
        ? maxSay ? Number(await redis.hget(index, "mid:" + target.messageId)) : target.messageId
        : Number(await redis.hget(index, "bot:" + target.messageId));
      if (!id) { await say("Не удалось связать этот ответ с твоим сообщением. Нажми «Ответить» на свою исходную реплику и напиши «забудь»."); return; }
      if (maxSay && await redis.hexists(index, "forgot:" + id)) { await say("Этот обмен уже удалён из памяти."); return; }
      const exchangeField = "user:" + id;
      const effects = readPrivateJson<ExchangeEffects>(privateHashFieldKey(index, exchangeField), await redis.hget(index, exchangeField));
      const replyId = await redis.hget<number>(index, "sent:user:" + id);
      const stickerId = await redis.hget<number>(index, "sticker:user:" + id);
      if (effects && replyId) effects.replyId = replyId;
      if (effects && stickerId) effects.stickerId = stickerId;
      const replyReceipt = key + ":reply:" + epoch + ":" + id;
      for (let attempt = 0; attempt < 4 && !plan; attempt++) {
        const [storeStamp, raw, stateStamp, stateRaw] = await redis.eval<string[], [string, string, string, string]>(
          `local s=redis.call('GET',KEYS[1]) or ''; local c=redis.call('GET',KEYS[2]) or ''
           return {redis.sha1hex(s),s,redis.sha1hex(c),c}`, [storeKey,key], []);
        const state = readPrivateJson<CompanionState>(key, stateRaw);
        if (!state) { await say("Сохранённый разговор не найден."); return; }
        const original = readPrivateJson<TherapyStore>(storeKey, raw);
        const store = { ...emptyStore(), ...(original ?? {}) };
        if (!normalizeStore(store)) throw new Error("invalid journal");
        const result = forgetExchange(store, state, id, effects, new Date().toISOString(), target.author === "user" ? target.text : undefined);
        if (!result.found) { await say("В истории компаньона и связанных автозаписях этот обмен не найден."); return; }
        const pending: Plan = { ids: [id, ...(replyId ? [replyId] : []), ...(stickerId ? [stickerId] : [])], missingReply: !replyId,
          needsReview: result.needsReview, clearBriefs: result.journalChanged };
        const asked = result.follow ? await readPrivateTextSnapshot(redis, askedKey) : null;
        const removeAsked = asked && readCompanionAsked(asked.text)?.planned === state.followUp?.text ? asked.stamp : "";
        const done = await redis.eval<string[], number>(
          `if redis.call('GET',KEYS[6])~=ARGV[5] or redis.call('GET',KEYS[7])~=ARGV[6] then return -1 end
           if redis.sha1hex(redis.call('GET',KEYS[1]) or '')~=ARGV[1] or redis.sha1hex(redis.call('GET',KEYS[2]) or '')~=ARGV[2] then return 0 end
           if ARGV[10]~='' and redis.sha1hex(redis.call('GET',KEYS[8]) or '')~=ARGV[10] then return 0 end
           if ARGV[3]~='' then redis.call('SET',KEYS[1],ARGV[3]) end
           redis.call('SET',KEYS[2],ARGV[4])
           redis.call('DEL',KEYS[9],KEYS[10])
           redis.call('HDEL',KEYS[3],'user:'..ARGV[7],'sent:user:'..ARGV[7],'bot:'..ARGV[8])
           redis.call('HSET',KEYS[3],'forgot:'..ARGV[7],'1')
           if ARGV[12]~='' then
             redis.call('HDEL',KEYS[3],'sticker:user:'..ARGV[7],'bot:'..ARGV[12])
             redis.call('HSET',KEYS[3],'forgot:'..ARGV[12],'1')
           end
           if ARGV[8]~='' then redis.call('HSET',KEYS[3],'forgot:'..ARGV[8],'1') end
           redis.call('SET',KEYS[4],ARGV[11],'EX',172800)
           redis.call('SET',KEYS[5],ARGV[9],'EX',172800)
           if ARGV[10]~='' then redis.call('DEL',KEYS[8]) end
           return 1`,
          [storeKey,key,index,replyReceipt,receipt,lock,"between:user:" + channelOwner + ":cache-id",askedKey,diarySearchKey(owner),diaryGeminiSearchKey(owner)],
          [storeStamp,stateStamp,original ? sealPrivateRecord(storeKey, JSON.stringify(result.store)) : "",
            sealPrivateRecord(key, JSON.stringify(result.state)),lease,epoch,String(id),
            replyId ? String(replyId) : "", sealPrivateRecord(receipt, JSON.stringify(pending)),removeAsked,
            sealPrivateRecord(replyReceipt, '{"sent":true}'), stickerId ? String(stickerId) : ""],
        );
        if (done < 0) throw new Error("forget scope changed");
        if (done === 1) plan = pending;
      }
      if (!plan) throw new Error("journal changed during forget");
    }
    if (plan.clearBriefs) await clearGeneratedBriefCache(redis, owner);
    let telegramIncomplete = plan.missingReply;
    for (const message_id of maxSay ? [] : plan.ids) {
      const result = await telegramCall<boolean>("deleteMessage", { chat_id: userId, message_id });
      if (!result.ok && !/message to delete not found/i.test(result.description)) telegramIncomplete = true;
    }
    const lines = ["Обмен удалён из памяти компаньона."];
    if (plan.needsReview) lines.push("В дневнике осталась запись, которую не удалось безопасно отделить. Проверь её вручную.");
    if (maxSay) lines.push("Сообщения в самом чате MAX останутся. Их можно удалить вручную.");
    else if (telegramIncomplete) lines.push("Оставшиеся сообщения в Telegram можно удалить вручную.");
    await say(lines.join(" "));
    await redis.set(receipt, sealPrivateRecord(receipt, '{"sent":true}'), { xx: true, ex: 172800 });
  } finally {
    await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", [lock], [lease]);
  }
}
