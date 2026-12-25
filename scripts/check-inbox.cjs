/* eslint-disable @typescript-eslint/no-require-imports */
// Local webhook requests with actual routing, signed endpoint configuration,
// in-memory chat state and mock I/O. No provider or messenger calls.
const assert = require("node:assert/strict");
const { seed, readState, redis, stateKey, trialWallet } = require("./check-author-integration.cjs");
const load = name => require("../src/lib/"+name+".ts");
const noop = async () => {};
const sent = [], notes = [];
const log = (who, text) => { if (process.env.INBOX_TRACE) console.log(who, text); };
global.fetch = async () => { throw Error("offline only"); };
Object.assign(process.env, { TELEGRAM_WEBHOOK_SECRET:"local", BOT_TOKEN:"local" });
require("next/server").NextResponse = Response;
let locked = true;
Object.assign(load("redis"), {
  forgetBotBlocked:noop, saveDeviceLocale:noop, redisConfigured:()=>true,
  loadDeviceLocale:()=>"ru", loadUserLocale:()=>"ru",
  loadWeekAccess:()=>({openedAt:locked?"2020-01-01T00:00:00Z":new Date().toISOString()}),
});
Object.assign(load("telegram-bot"), {
  isBotCommand:(text,name)=>text.split(" ")[0]==="/"+name, ensureTelegramBlocks:noop,
  publishBotCommands:noop, miniAppKeyboard:()=>undefined, onboardReplyMarkup:rows=>rows,
  telegramRequest:async (_,p)=>{sent.push(p.text);log("Бот",p.text);return true;},
  sendCompanionMessage:async p=>{sent.push(p.text);log("Бот",p.text);return ++seq;},
  sendCompanionSticker:async ()=>{log("Стикер","🤍");return ++seq;},
  downloadTelegramFile:async ()=>({ok:true,bytes:Buffer.from("voice"),path:"x.ogg"}),
});
load("evening-checkin-server").rememberIncomingMessage=noop;
load("poll-day").rememberQuietChat=noop;
load("analytics").trackServerEvent=noop;
load("journal-server").appendBotMessageToToday=async (_,text)=>notes.push(text);
Object.assign(load("voice"),{
  voiceKeyReady:()=>true,transcribeVoice:async()=>({ok:true,text:"Сегодня я рисовала."}),
});
const {POST}=require("../src/app/api/telegram/webhook/route.ts");
let seq=10;
async function send(text,voice=false) {
  log("Человек",voice?"[голосовое] "+text:text);
  const message={message_id:++seq,chat:{id:123,type:"private"},from:{id:123},
    ...(voice?{voice:{file_id:"local"},caption:text}:{text})};
  const response=await POST(new Request("http://localhost",{method:"POST",
    headers:{"x-telegram-bot-api-secret-token":"local"},body:JSON.stringify({message})}));
  assert.equal(response.status,200);
  return sent.pop();
}
async function run(){
  for (const voice of [false,true]) {
    seed();redis.del(stateKey);
    const balance=trialWallet(10);
    assert.match(await send(voice?"":"(",voice),/ИИ-компаньон/);
    assert.equal(readState().intake.step,"welcome");
    assert.equal(balance(),10);
    assert.deepEqual(notes,[]);
    await send("/note секрет",voice);
    assert.deepEqual(notes.splice(0),[voice?"секрет\nСегодня я рисовала.":"секрет"]);
    assert.equal(balance(),10);
  }
  locked=false;
  await send("/note");
  await send("/noteworthy пример");
  assert.deepEqual(notes,[]);
  await send("/note@BetweenJournalBot  первая\nзапись");
  await send("/note",true);
  assert.deepEqual(notes,["первая\nзапись","Сегодня я рисовала."]);
  seed();redis.del(stateKey);
  const notices=[];
  trialWallet(0,false,kind=>notices.push(kind));
  await send("привет");
  assert.deepEqual(notices,["empty"]);
  assert.equal(notes.length,2);
  assert.equal(readState(),null);
  let offers=0;
  load("telegram-paywall").sendTelegramPaywall=async()=>offers++;
  load("telegram-bot").downloadTelegramFile=()=>{throw Error("unexpected download");};
  await send("",true);
  assert.equal(offers,1);
  seed();redis.del(stateKey);
  trialWallet(10);
  assert.match(await send("Я не могу дышать"),/экстренн|скорую/iu);
  assert.equal(notes.length,2);
  console.log("OK Telegram inbox, voice, intake, explicit notes, limit, urgent first contact");
}
run().catch(error=>{console.error(error);process.exitCode=1;});
