/* eslint-disable @typescript-eslint/no-require-imports -- local isolated test process */
"use strict";
// Synthetic actors only. Replay a fixed chat through real storage and app projection.
// Planner and author are fixtures. This isolates diary processing from reply quality.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const dir = path.join(__dirname, ".sessions");
const [,, label="d24"] = process.argv;
const replay=process.argv.includes("--replay")?JSON.parse(fs.readFileSync(path.join(__dirname,"diary-replay.json"),"utf8")):null;
const episodes=!!replay||process.argv.includes("--episodes");
assert.match(label,/^[a-z][a-z0-9_-]{0,40}$/);
fs.mkdirSync(dir,{recursive:true});
const lines = fs.readFileSync(path.join(__dirname,"diary-story.txt"),"utf8").trim().split(/\r?\n/);
const story = [];
let time, session = 0;
for (const line of lines) {
  if (/^\d\d \d\d:\d\d$/.test(line)) {
    time = Date.parse("2026-12-"+line.replace(" ","T")+":00Z");
    session++;
  } else {
    const [user,reply] = line.split(" | ");
    assert(user && reply);
    story.push({ user,reply,time,session,n:story.length+1 });
    time += 60000;
  }
}
const fields=JSON.parse(fs.readFileSync(path.join(__dirname,"diary-fields.json"),"utf8"));
assert.equal(story.length,fields.length);
const log = (...args) => process.stdout.write(args.join(" ")+"\n");
for (const key of Object.keys(process.env))
  if (/^(AITUNNEL|COMPANION|BETWEEN|TELEGRAM|VERCEL|REDIS|UPSTASH|OPENAI|POSTHOG|BOT_TOKEN)/i.test(key))
    delete process.env[key];
process.env.TZ = "UTC";
if (episodes) process.env.COMPANION_DIARY_MODE="episodes";
process.env.AITUNNEL_BASE_URL="https://offline.invalid/v1";
let serial=0;
crypto.randomUUID=globalThis.crypto.randomUUID=()=>"30000000-0000-4000-8000-"+String(++serial).padStart(12,"0");
const Clock=Date;
let now=story[0].time;
global.Date=class extends Clock {
  constructor(...args){if(args.length)super(...args);else super(now)}
  static now(){return now}
};
require("node:net").Socket.prototype.connect=()=>{throw Error("No network")};
console.log=console.warn=console.info=()=>{};
const {seed,readState,readJournal,handleCompanion,redis,stateKey}=require("../check-author-integration.cjs");
const lib=name=>require("../../src/lib/"+name+".ts");
const {visibleJournal,declinesDiaryMemory}=lib("companion-diary-entry");
const {normalizeStore}=lib("migrate");
const {emptyStore}=lib("types");
const {moodHistoryReply}=lib("mood-history");
const {explicitNote,companionWeek,labelLegacyCompanionFragments}=lib("companion-memory");
const {runDiaryJob}=lib("companion-diary-worker");
const {diaryPause}=lib("companion-diary-episodes");
const pending=Symbol("next offline request");
let request=0;
let consumed=false;
async function ask(system,input) {
  const file=path.join(dir,label+"-call-"+request+".json");
  const digest=crypto.createHash("sha256").update(JSON.stringify([system,input])).digest("hex");
  let answer;
  if(replay){
    const saved=replay[request];
    assert.equal(saved?.digest,digest,"changed diary request "+request);
    answer=saved.answer;
  }else if(fs.existsSync(file)){
    const saved=JSON.parse(fs.readFileSync(file,"utf8"));
    assert.equal(saved.digest,digest,"changed diary request "+request);
    answer=saved.answer;
  }else{
    const line=consumed?"":fs.readFileSync(0,"utf8").trim();
    if(!line){log(JSON.stringify({request,system,input}));throw pending}
    answer=JSON.parse(line);
    fs.writeFileSync(file,JSON.stringify({digest,answer}),{flag:"wx"});
    consumed=true;
  }
  request++;
  return answer;
}
const visible=()=>visibleJournal(labelLegacyCompanionFragments(normalizeStore(readJournal()??emptyStore()),readState()));
const artifacts = {entries:[],themes:[],marks:[],trace:[]};
const topics=new Map(), ids=new Map();
let current, notes, requests, errors=[];
global.fetch=async (url,init)=>{
  assert.equal(new URL(url).hostname,"offline.invalid");
  const b=JSON.parse(init.body);
  const schema=b.response_format?.json_schema?.name;
  requests.push(schema??b.response_format?.type??null);
  const output=schema==="companion_card_plan"?{moves:[],ending:"open"}:
    {reply:current.reply,notes,usedCards:[],noCardReason:"support",followUp:"",discussionTopicId:""};
  return Response.json({choices:[{finish_reason:"stop",message:{role:"assistant",content:JSON.stringify(output)}}]});
};
async function run(){
  seed();
  for(const turn of story){
    current=turn;
    const {user,n}=turn;
    now=turn.time;
    const prior=visible();
    requests=[];
    const replies=[];
    const messageId=100+2*n;
    notes=fields[n-1].map(note=>{
      if(!user.includes(note.quote))errors.push([n,"quote"]);
      if(note.feelingQuote&&!note.quote.includes(note.feelingQuote))errors.push([n,"feeling"]);
      return {...note,topicId:topics.get(note.topicId)??null,beforeId:ids.get(note.beforeId)??null};
    });
    const input={userId:123,text:user,messageId,say:async reply=>{replies.push(reply);return messageId+1}};
    assert(await handleCompanion(input),"No delivery "+n);
    const store=visible();
    const changes=store.entries.filter(e=>prior.entries.find(p=>p.id===e.id)?.body!==e.body);
    for(const entry of changes){
      const topic=store.themeLinks.find(l=>l.entryId===entry.id)?.themeId;
      if(topic)topics.set(n,topic);
      ids.set(n,entry.id);
    }
    const before=[requests.length,replies.length];
    await handleCompanion(input);
    assert.deepEqual([requests.length,replies.length],before);
    assert.deepEqual(visible(),store);
    artifacts.trace.push({n,requests,identical:replies[0]===turn.reply,changes:changes.map(e=>e.id)});
    if(episodes && story[n]?.session!==turn.session) {
      now+=diaryPause+1000;
      while(readState().diaryBatch?.turns.length) {
        const old=visible();
        const batch=readState().diaryBatch;
        const ok=await runDiaryJob(redis,stateKey,ask,now);
        assert(ok,"worker did not commit");
        const saved=visible().entries.filter(e=>!old.entries.some(p=>p.id===e.id));
        for(const entry of saved) {
          for(const row of batch.turns) {
            const index=stateKey+":exchanges:test-epoch:123", field="user:"+row.id;
            const {privateHashFieldKey,readPrivateJson}=lib("private-storage");
            const effects=readPrivateJson(privateHashFieldKey(index,field),redis.hget(index,field));
            if(effects?.contributions.some(c=>c.entryId===entry.id))artifacts.trace[(row.id-100)/2-1].changes.push(entry.id);
          }
        }
      }
    }
  }
  const store=visible();
  artifacts.entries=store.entries.slice().reverse().map(e=>({
    date:e.date,body:e.body,feelings:e.feelings,
    ...(e.conversationMood && {mood:e.conversationMood}),...(e.discovery && {insight:e.discovery}),
    turns:artifacts.trace.filter(t=>t.changes.includes(e.id)).map(t=>t.n),
    topics:store.themes.filter(t=>store.themeLinks.some(l=>l.themeId===t.id&&l.entryId===e.id)).map(t=>t.title)
  }));
  artifacts.themes=store.themes.map(t=>({title:t.title,count:t.count,status:t.status}));
  artifacts.marks=[...new Set(store.entries.map(e=>e.date))].sort().map(date=>({
    date,week:companionWeek(store,date)?.days.find(d=>d.date===date)?.feelings,
    answer:moodHistoryReply(store,"Какое у меня было настроение сегодня?",date,"UTC")?.text
  }));
  if(replay) {
    assert.equal(request,replay.length);
    assert.equal(artifacts.entries.length,17);
    assert.equal(artifacts.entries.filter(e=>e.mood).length,9);
    assert.equal(artifacts.entries.filter(e=>e.insight).length,2);
    assert.deepEqual(artifacts.entries.filter(e=>e.mood).map(e=>e.date).slice(0,2),["2026-12-01","2026-12-01"]);
  }
  artifacts.invalid=errors;
  assert.deepEqual(errors, [], "Source excerpts must match the synthetic messages");
  const string=JSON.stringify(artifacts,null,2);
  for(const {n,user} of story){
    if(declinesDiaryMemory(user))assert(!artifacts.trace[n-1].changes.length);
    else if(explicitNote(user))assert(artifacts.entries.some(e=>e.body===explicitNote(user)));
  }
  const dest=path.join(dir,label+"-journal.json");
  if(fs.existsSync(dest))assert.deepEqual(JSON.parse(fs.readFileSync(dest,"utf8")),JSON.parse(string));
  else fs.writeFileSync(dest,string,{flag:"wx"});
  log(JSON.stringify({turns:story.length,session,entries:store.entries.length,themes:store.themes.length,errors,changedReplies:artifacts.trace.filter(t=>!t.identical).map(t=>t.n)}));
}
run().catch(e=>{if(e!==pending){console.error(current?.n,e);process.exitCode=1}});
