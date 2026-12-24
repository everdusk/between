import type { Redis } from "@upstash/redis";
import { createHash } from "node:crypto";
import { normalizeAitunnelKey } from "@/app/api/brief/route";
import { readPrivateJson, sealPrivateRecord, privateHashFieldKey } from "./private-storage";
import { journalErasureKey, readUserStoreSnapshot, storeKey } from "./redis";
import { resolveJournalId, resolveMaxJournalId } from "./web-account-store";
import { maxStorageId } from "./web-account";
import { normalizeStore } from "./migrate";
import { emptyStore } from "./types";
import { exchangeEffects, type ExchangeEffects } from "./companion-forget";
import type { CompanionState } from "./companion-memory";
import { companionProviderFor } from "./companion-provider";
import { compileDiary, diaryAuthor, diaryCheck, diaryDrafts, diaryDue, diaryInput, diaryWindow,
  episodeDiaryEnabled, type DiaryTurn } from "./companion-diary-episodes";

export type DiaryWriter = (system:string, input:unknown) => Promise<unknown>;

function writer(signal: AbortSignal): DiaryWriter {
  const key = normalizeAitunnelKey(process.env.AITUNNEL_API_KEY);
  const base = (process.env.AITUNNEL_BASE_URL?.trim() || "https://api.aitunnel.ru/v1").replace(/\/+$/, "");
  const model = "gpt-6-luna";
  return async (system, input) => {
    if (!key) throw Error("diary provider unavailable");
    const response = await fetch(base+"/chat/completions",{
      method:"POST",signal, headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({model, provider:companionProviderFor(model), max_tokens:2600,
        reasoning:{effort:"none",exclude:true},response_format:{type:"json_object"},
        messages:[{role:"system",content:system},{role:"user",content:JSON.stringify(input)}]}),
    });
    if (!response.ok) throw Error("diary generation failed");
    const choice = (await response.json()).choices?.[0];
    if (choice?.finish_reason !== "stop" || !choice.message?.content) throw Error("incomplete diary generation");
    return JSON.parse(choice.message.content);
  };
}

export async function collectEpisode(store: ReturnType<typeof emptyStore>, turns: DiaryTurn[], ask: DiaryWriter, namespace: string) {
  const input = diaryInput(store,turns);
  const drafts = diaryDrafts(store,turns,await ask(diaryAuthor,input));
  const checked = drafts.length ? await ask(diaryCheck,{...input,entries:drafts}) : {checks:[]};
  return compileDiary(store,turns,drafts,checked,namespace,new Date().toISOString());
}

const commitScript = `-- diary:commit
     if redis.call('GET',KEYS[2])~=ARGV[1] or redis.call('EXISTS',KEYS[3])==1 or
        redis.call('GET',KEYS[4])~=ARGV[2] or redis.call('EXISTS',KEYS[7])==1 or (redis.call('GET',KEYS[8]) or '')~=ARGV[7] or
        redis.sha1hex(redis.call('GET',KEYS[5]) or '')~=ARGV[3] then return 0 end
     for i=8,#ARGV,2 do if redis.call('HEXISTS',KEYS[6],ARGV[i])==0 then return 0 end end
     for i=8,#ARGV,2 do redis.call('HSET',KEYS[6],ARGV[i],ARGV[i+1]) end
     if ARGV[4]~='' then redis.call('SET',KEYS[5],ARGV[4]) end
     redis.call('SET',KEYS[2],ARGV[5])
     if ARGV[6]=='' then redis.call('ZREM',KEYS[1],KEYS[2]) else redis.call('ZADD',KEYS[1],ARGV[6],KEYS[2]) end
     return 1`;

// Claim a short lease by moving the due score. A worker crash leaves the job retryable.
// No lock is held while the writer runs. Any intervening edit or turn cancels the commit.
export async function runDiaryJob(redis: Redis,key: string,ask: DiaryWriter,now: number) {
  const claim = await redis.eval<string[],string | null>(
    `-- diary:claim
     local score=redis.call('ZSCORE',KEYS[1],KEYS[2])
     if not score or tonumber(score)>tonumber(ARGV[1]) or redis.call('EXISTS',KEYS[3])==1 then return false end
     local data=redis.call('GET',KEYS[2])
     if not data then redis.call('ZREM',KEYS[1],KEYS[2]); return false end
     redis.call('ZADD',KEYS[1],ARGV[2],KEYS[2]); return 'raw:'..data`,
    [diaryDue,key,key+":lock"],[String(now),String(now+120000)]);
  if (!claim) return;
  const raw = claim.slice(4);
  const state = readPrivateJson<CompanionState>(key,raw);
  const batch = state?.diaryBatch;
  if (!state || !batch?.turns.length) {
    await redis.eval("if redis.call('GET',KEYS[2])==ARGV[1] then redis.call('ZREM',KEYS[1],KEYS[2]) end",
      [diaryDue,key],[raw]);
    return;
  }
  const {owner,userId,max,epoch} = batch;
  const channelOwner = max ? maxStorageId(userId) : owner;
  const cacheKey = "between:user:"+channelOwner+":cache-id";
  const journal = storeKey(owner);
  const index = key+":exchanges:"+epoch+":"+userId;
  const erasing = journalErasureKey(owner);
  const binding = "between:acct:"+(max ? "max:" : "tg:")+userId;
  const expected = owner.startsWith("web:") ? owner.slice(4) : "";
  const account = () => max ? resolveMaxJournalId(userId) : resolveJournalId(userId);
  const current = async () => (await redis.get(cacheKey)) === epoch && (await account()) === owner &&
    !(await redis.exists(erasing));
  if (!await current()) {
    // Drop obsolete work on account switches. Never reassign it to a new journal.
    const clean = sealPrivateRecord(key,JSON.stringify({...state,diaryBatch:undefined}));
    await redis.eval("if redis.call('GET',KEYS[2])==ARGV[1] and redis.call('EXISTS',KEYS[3])==0 then redis.call('SET',KEYS[2],ARGV[2]); redis.call('ZREM',KEYS[1],KEYS[2]) end",
      [diaryDue,key,key+":lock"],[raw,clean]);
    return;
  }
  const {stamp,original} = await readUserStoreSnapshot(redis,journal);
  const store = original ? normalizeStore(original) : emptyStore();
  if (!store) throw Error("bad diary snapshot");
  const turns = diaryWindow(batch);
  const namespace = createHash("sha256").update(key+"|"+epoch).digest("hex").slice(0,20);
  const generate = () => collectEpisode(store,turns,async (system,input) => {
    // In particular, never repeat a revoked disclosure to the second pass.
    const live = await redis.eval<string[],number>(
      `-- diary:current
       if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('GET',KEYS[2])~=ARGV[2] or
          (redis.call('GET',KEYS[6]) or '')~=ARGV[4] or redis.call('EXISTS',KEYS[3],KEYS[4])>0 or redis.sha1hex(redis.call('GET',KEYS[5]) or '')~=ARGV[3] then return 0 end
       return 1`,[key,cacheKey,key+":lock",erasing,journal,binding],[raw,epoch,stamp,expected]);
    if (!live || await account() !== owner) throw Error("diary source changed");
    return ask(system,input);
  },namespace);
  const remaining = batch.turns.slice(turns.length);
  const next = sealPrivateRecord(key,JSON.stringify({...state,diaryBatch:remaining.length ? {...batch,failures:undefined,turns:remaining} : undefined}));
  let result: Awaited<ReturnType<typeof generate>>;
  try {
    result = await generate();
  } catch (error) {
    // Limit paid retries. A stale snapshot, lock or account change never consumes an attempt.
    const failures = (batch.failures ?? 0) + 1;
    const retry = failures < 3;
    const saved = retry ? sealPrivateRecord(key, JSON.stringify({...state, diaryBatch:{...batch, failures}})) : next;
    const due = retry ? String(now + failures * 120000) : remaining.length ? String(now) : "";
    const applied = await redis.eval<string[],number>(commitScript,
      [diaryDue,key,key+":lock",cacheKey,journal,index,erasing,binding],
      [raw,epoch,stamp,"",saved,due,expected]);
    if (applied && !retry) console.warn("diary_window_failed");
    throw error;
  }
  const additions = result.store.entries.slice(0,result.store.entries.length-store.entries.length);
  const written = !additions.length ? "" : sealPrivateRecord(journal,JSON.stringify({
    ...(original ?? store),entries:[...additions,...(original ?? store).entries],themes:result.store.themes,
    themeLinks:result.store.themeLinks,judgeSettled:result.store.judgeSettled,
  }));
  // Register the complete generated paragraph against every contributing exchange.
  // Forgetting any one removes the whole synthesis unless the user has edited it.
  const effects = await Promise.all([...result.links].map(async ([id,entries]) => {
    const field = "user:"+id;
    const fieldKey = privateHashFieldKey(index,field);
    const previous = readPrivateJson<ExchangeEffects>(fieldKey,await redis.hget(index,field));
    if (!previous) throw Error("missing diary exchange");
    const extra = exchangeEffects([],entries);
    return [field,sealPrivateRecord(fieldKey,JSON.stringify({...previous,contributions:[...previous.contributions,...extra.contributions]}))];
  }));
  if (!await current()) return;
  const committed = await redis.eval<string[], number>(
    commitScript,[diaryDue,key,key+":lock",cacheKey,journal,index,erasing,binding],
    [raw,epoch,stamp,written,next,remaining.length ? String(now) : "",expected,...effects.flat()]);
  return committed === 1;
}

export async function runDueDiaries(redis:Redis) {
  if (!episodeDiaryEnabled()) return;
  const now=Date.now();
  const keys=await redis.zrange<string[]>(diaryDue,0,now,{byScore:true,offset:0,count:8});
  const results=await Promise.allSettled(keys.map(key=>runDiaryJob(redis,key,writer(AbortSignal.timeout(24000)),now)));
  if (results.some(r=>r.status==="rejected")) console.warn("diary_job_failed");
}
