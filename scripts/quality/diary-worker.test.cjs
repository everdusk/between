/* eslint-disable @typescript-eslint/no-require-imports -- isolated synthetic integration */
"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
for (const key of Object.keys(process.env))
  if (/^(AITUNNEL|COMPANION|BETWEEN|TELEGRAM|VERCEL|REDIS|UPSTASH|OPENAI|POSTHOG|BOT_TOKEN)/i.test(key))
    delete process.env[key];
process.env.COMPANION_DIARY_MODE="episodes";
process.env.AITUNNEL_BASE_URL="https://offline.invalid/v1";
require("node:net").Socket.prototype.connect=()=>{throw Error("No network")};
const {seed,readState,readJournal,handleCompanion,redis,stateKey,epoch}=require("../check-author-integration.cjs");
const lib=name=>require("../../src/lib/"+name+".ts");
const {runDiaryJob}=lib("companion-diary-worker");
const {diaryWindow,diaryInput,diaryDrafts,compileDiary,enqueueDiary,diaryPause}=lib("companion-diary-episodes");
const {privateHashFieldKey,readPrivateJson,sealPrivateRecord}=lib("private-storage");
const {forgetExchange}=lib("companion-forget");
const {applyJournalWrite}=lib("journal-api");
const {emptyStore}=lib("types");
const {normalizeStore}=lib("migrate");
const {companionWeek,companionContext}=lib("companion-memory");
const {moodHistoryReply}=lib("mood-history");
const {maxCompanionKey}=lib("companion-server");
const account={owner:"fixture",epoch,userId:123,max:false};
const later=()=>Date.now()+diaryPause+500;
const note="Мне тревожно перед выступлением.";
const second="Я составила план.";
const body=note+" "+second;
const entry={body,title:"Выступление",topic:0,sources:[1,2],mood:note,insight:""};
const check={index:0,save:true,topic:true,moodText:note,evidence:note,insight:false,progress:false};
const source=(id,text,date="2026-12-01")=>({id,date,text,at:date+"T11:00:00.000Z"});
const turns=[source(1,note),source(2,second)];
const ask=async (_,input)=>input.entries?{checks:[check]}:{entries:[entry]};
function compile(store,items,proposed,rating) {
  const drafts=diaryDrafts(store,items,{entries:[proposed]});
  return compileDiary(store,items,drafts,{checks:[rating]},"test",items[0].at).store;
}
async function send(id,text,opts={}) {
  global.fetch=async (url,init)=>{
    assert.equal(new URL(url).hostname,"offline.invalid");
    const s=JSON.parse(init.body).response_format?.json_schema?.name;
    const output=s==="companion_card_plan"?{moves:[],ending:"open"}:
      {reply:"А что тебе сейчас важнее всего?",notes:[],usedCards:[],noCardReason:"support",followUp:"",discussionTopicId:""};
    return Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:JSON.stringify(output)}}]});
  };
  return handleCompanion({userId:123,messageId:id,text,say:async()=>id+1,...opts});
}
test("automatic delivery is deferred, repeat webhook and duplicate worker are harmless, forget either source",async()=>{
  seed();
  await send(110,note);await send(110,note);await send(112,second);
  assert.deepEqual(readState().diaryBatch.turns.map(t=>t.id),[110,112]);
  assert.equal(readJournal()?.entries.length??0,0);
  assert.equal(await runDiaryJob(redis,stateKey,ask,Date.now()),undefined);
  assert.equal(await runDiaryJob(redis,stateKey,ask,later()),true);
  assert.equal(await runDiaryJob(redis,stateKey,ask,later()),undefined);
  assert.equal(readJournal().entries.length,1);
  assert.equal(readJournal().entries[0].body,body);
  for(const id of [110,112]) {
    const index=stateKey+":exchanges:"+epoch+":123",field="user:"+id;
    const effects=readPrivateJson(privateHashFieldKey(index,field),redis.hget(index,field));
    const gone=forgetExchange(readJournal(),readState(),id,effects,new Date().toISOString());
    assert.equal(gone.store.entries.length,0);
    assert.equal(gone.store.themes.length,0);
  }
});
test("manual saves stay literal and immediate, withdrawal removes the target before synthesis",async()=>{
  seed();
  await send(120,"Запиши: Моя запись. Без изменений!");
  assert.equal(readJournal().entries[0].body,"Моя запись. Без изменений!");
  assert(!readState().diaryBatch);
  await send(122,note);await send(124,second);
  await send(126,"Это не записывай",{replyTo:{messageId:124,author:"user",text:second}});
  await send(128,"Я пока не хочу про это.");
  assert.deepEqual(readState().diaryBatch.turns.map(t=>t.id),[122]);
  await send(130,"Не записывай весь разговор.");
  assert(!readState().diaryBatch?.turns.length);
  assert.equal(readJournal().entries.length,1);
});
test("failure, retry and MAX rebinding",async()=>{
  for(const changed of [true,false]){
    seed();
    const key=maxCompanionKey(123);
    const web=lib("web-account-store");
    web.resolveMaxJournalId=()=>"fixture";
    redis.set("between:user:max:123:cache-id",epoch);
    redis.set(key,sealPrivateRecord(key,JSON.stringify(readState())));
    const max={receiptId:"testmax",mid:123,notice:async()=>{},startTyping:()=>undefined};
    await assert.rejects(send(140,note,{max,say:async()=>false}),/delivery/);
    const state=()=>readPrivateJson(key,redis.get(key));
    assert(!state().diaryBatch);
    if(changed) web.resolveMaxJournalId=()=>"web:other";
    await send(140,note,{max});
    if(changed){assert(!state().diaryBatch);continue}
    assert.deepEqual(state().diaryBatch.turns.map(t=>t.id),[140]);
    assert(await runDiaryJob(redis,key,async(_,input)=>input.entries?{checks:[check]}:
      {entries:[{...entry,body:note,sources:[1]}]},later()));
    assert.equal(readJournal().entries[0].body,note);
  }
});
test("concurrent edit stops the verifier and cannot be overwritten at commit",async()=>{
  for(const phase of [1,2]){
    seed();await send(150,note);await send(152,second);
    let calls=0;
    const worker=runDiaryJob(redis,stateKey,async(s,i)=>{
      if(++calls===phase)redis.set("store:fixture",sealPrivateRecord("store:fixture",JSON.stringify(emptyStore())));
      return ask(s,i);
    },later());
    if(phase===1)await assert.rejects(worker,/changed/);
    else assert.equal(await worker,false);
    assert.equal(calls,phase);assert.equal(readJournal().entries.length,0);
    assert.equal(readState().diaryBatch.turns.length,2);
  }
});
test("source, batch boundary and malformed verdict guards",()=>{
  assert.throws(()=>diaryDrafts(emptyStore(),turns,{entries:[{...entry,sources:[3]}]}));
  assert.throws(()=>diaryInput(emptyStore(),[source(1,"Не записывай мою историю")]));
  const drafts=diaryDrafts(emptyStore(),turns,{entries:[entry]});
  assert.throws(()=>compileDiary(emptyStore(),turns,drafts,{checks:[]},"a",turns[0].at));
  const result=compile(emptyStore(),turns,entry,{...check,evidence:"выдуманная фраза"});
  assert(!result.entries[0].conversationMood);
  assert.equal(compile(emptyStore(),turns,entry,{...check,save:false}).entries.length,0);
  assert.equal(diaryWindow({...account,turns:[turns[0],{...turns[1],boundary:true}]}).length,1);
  assert.equal(diaryWindow({...account,turns:[turns[0],source(3,second,"2026-12-02")]}).length,1);
  let batch;
  for(let i=1;i<=49;i++) batch=enqueueDiary(batch,account,{...source(i,note),boundary:i===1});
  assert.equal(batch.turns[0].id,1);assert(batch.turns[0].boundary);
});
test("dated mood observations remain separate, manual changes and deletion revoke derived data",()=>{
  const store=compile(emptyStore(),turns,entry,check);
  const old=store.entries[0];
  assert.deepEqual(old.feelings,[]);
  assert.deepEqual(companionWeek(store,old.date).days[0].fromConversation,[note]);
  const query="Какое у меня было настроение сегодня?";
  assert(moodHistoryReply(store,query,old.date).text.includes(note));
  const edit={...old,body:"Ошибочно записано «"+body+"»",updatedAt:"2026-12-02T18:00:00Z"};
  const changed=normalizeStore(applyJournalWrite(store,{...store,entries:[edit]}));
  assert(!changed.entries[0].conversationMood);
  assert(!moodHistoryReply(changed,query,old.date).text.includes(note));
  assert(!changed.themes[0].review?.length);
  const gone=applyJournalWrite(store,store,[old.id]);
  assert.equal(diaryInput(gone,turns).known.length,0);
  assert(!JSON.stringify(companionContext(gone,"Мои темы")).includes(note));
});
test("only verified personal progress with earlier history reaches successes",()=>{
  const store=compile(emptyStore(),turns,entry,check);
  const win="С планом мне было спокойнее. Я впервые выступила без подсказок.";
  const newer=[source(4,win,"2026-12-07")];
  const item={body:win,topic:1,title:"",sources:[1],mood:"",insight:win};
  for(const progress of [true,false]){
    const next=compile(store,newer,item,{...check,insight:true,progress});
    assert.equal(next.themes.length,1);
    assert.equal(next.entries[0].discovery,win);
    assert.equal(next.themes[0].review.some(e=>e.success===win),progress);
    const context=companionContext(next,"Мои темы");
    assert(JSON.stringify(context).includes(win));
    const gone=applyJournalWrite(next,next,[next.entries[0].id]);
    assert(!JSON.stringify(companionContext(gone,"Мои темы")).includes(win));
  }
});

test("repeated invalid output only retires the failed window and stops paid retries",async()=>{
  seed();
  await send(300,note);
  let attempts=0;
  const bad=async()=>{attempts++;return {entries:"not an array"}};
  const start=later();
  for(let i=0;i<4;i++){
    const run=runDiaryJob(redis,stateKey,bad,start+i*300000);
    if(i<3)await assert.rejects(run,/bad diary/);
    else await run;
  }
  assert.equal(attempts,3);
  assert(!readState().diaryBatch);
  assert.equal(readJournal(),null);
  await send(302,note);await send(304,second);
  assert(await runDiaryJob(redis,stateKey,ask,later()));
  assert.equal(readJournal().entries[0].body,body);
});
