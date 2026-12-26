// Interactive seller login only. Never read a browser profile or saved credentials.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { NalogApi } from "lknpd-nalog-api-ts";

const signingKey=new URL(".env.login-key",import.meta.url);
const target="https://www.between-journal.ru/api/npd/connect";
const tax="https://lknpd.nalog.ru";

async function ask(label,hidden=false) {
  const muted=new Writable({write(_chunk,_encoding,done){done();}});
  const rl=createInterface({input:process.stdin,output:hidden?muted:process.stdout,terminal:true,historySize:0});
  process.stdout.write(label+" ");
  try { return (await rl.question("")).trim(); }
  finally { rl.close(); if(hidden) process.stdout.write("\n"); }
}

async function main() {
  if (process.argv[2]==="init") {
    const pair=generateKeyPairSync("ed25519");
    writeFileSync(signingKey,pair.privateKey.export({format:"pem",type:"pkcs8"}),{mode:0o600,flag:"wx"});
    console.log(pair.publicKey.export({format:"der",type:"spki"}).toString("base64"));
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error();
  const key=createPrivateKey(readFileSync(signingKey));
  console.log("Between · Автоматические чеки НПД");
  console.log("Вход в ФНС через неофициальную библиотеку. Пароль или код отправляются только на "+tax+".");
  console.log("После подтверждения сервер Between получит доступ к сессии ФНС и будет выпускать чеки за новые рублёвые подписки и продления.");
  console.log("Существующие чеки и прежние платежи при первом подключении не обрабатываются.");
  const mode=await ask("1 — вход по СМС, 2 — ИНН и пароль кабинета физлица, Enter — выход.");
  if (!["1","2"].includes(mode)) return;
  const owner=(await ask("Твоя почта для уведомлений и исключения собственных покупок (как при оплате 416 ₽)")).toLowerCase();
  if (!/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(owner)) return console.log("Проверь адрес почты.");
  const send=globalThis.fetch;
  globalThis.fetch=(url,options)=>{
    if(new URL(url).origin!==tax) throw Error();
    return send(url,{...options,redirect:"error",signal:AbortSignal.timeout(20000)});
  };
  const deviceId=randomUUID();
  const api=new NalogApi({deviceId,saveToken:false,autoRefreshToken:false});
  if(mode==="1") {
    const phone=await ask("Телефон в формате 7XXXXXXXXXX");
    if(!/^7\d{10}$/.test(phone)) return console.log("Нужно 11 цифр с семёрки.");
    const challenge=await api.requestSmsCode(phone);
    await api.authByPhone(phone,challenge,await ask("Код ФНС (ввод скрыт)",true));
  } else {
    const inn=await ask("ИНН самозанятой");
    if(!/^\d{12}$/.test(inn)) return console.log("Нужно 12 цифр.");
    await api.authByInn(inn,await ask("Пароль ФНС (ввод скрыт)",true));
  }
  const profile=await api.getUserInfo();
  if (!/^\d{12}$/.test(profile.inn)) throw Error();
  console.log("ФНС подтвердила вход. ИНН заканчивается на "+profile.inn.slice(-4)+".");
  console.log("Тестовые покупки с адресом "+owner+" останутся на ручной проверке. Сюда же придут уведомления о сбоях.");
  console.log("Сессия будет передана по HTTPS в "+target+" и сохранена зашифрованной. Пароль и СМС туда не передаются.");
  if(await ask("Включить автовыдачу? 1 — да, Enter — отмена.")!=="1") return;
  const state=api.getAuthState();
  const body=JSON.stringify({deviceId,owner,token:state.accessToken,refreshToken:state.refreshToken,
    expires:+state.tokenExpireIn,at:Date.now()});
  const signature=sign(null,Buffer.from(body),key).toString("base64url");
  const res=await send(target,{method:"POST",body,redirect:"error",signal:AbortSignal.timeout(35000),
    headers:{"Content-Type":"application/json","x-between-signature":signature}});
  if(!res.ok || !(await res.json()).ok) {
    console.log("Подключение не подтверждено. Статус "+res.status+". Проверь настройки сервера.");
    process.exitCode=1;
    return;
  }
  console.log("Between подтвердил подключение. Автовыдача включена. Окно можно закрыть.");
}
main().catch(()=>{
  console.error("Не удалось подтвердить подключение. Проверь доступ к ФНС и Between. Не пересылай код и пароль.");
  process.exitCode=1;
});
