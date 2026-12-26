import { getRedis } from "./redis";
import { mailConfigFromEnv, smtpSend } from "./otp-mail";
import { current, enabled, fresh, locked, seller, taxRequest, type TaxSession } from "./npd-session";
import { loadSale, moveSale, receiptDue, type Sale } from "./npd-queue";
import { inspectSale, paymentTime, receiptDescription } from "./npd-check";

const minute = 60_000;
const msk = (ms:number) => new Date(ms+3*3600000).toISOString().slice(0,-1)+"+03:00";

async function letter(to:string,subject:string,text:string) {
  const config=mailConfigFromEnv();
  if (!config?.secure || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(to)) throw Error("mail");
  await smtpSend(config,{to,subject,text});
}

async function notify(raw:string,sale:Sale,reason:string) {
  const review:Sale={...sale,stage:"review",reason};
  const key=await moveSale(raw,review,5*minute);
  if (!key) return;
  console.error("npd_review",reason);
  const recipient=process.env.NPD_ALERT_EMAIL || (await current())?.owner;
  if (recipient) {
    const message = {
      earlier:"Платёж до запуска автовыдачи. Проверь, был ли уже оформлен чек.",
      own:"Возможна собственная оплата. Автоматический выпуск пропущен.",
      unknown:"ФНС могла принять продажу. Перед ручным оформлением проверь историю чеков.",
      registration:"ЮKassa вернула статус регистрации чека. Проверь, нет ли уже готового чека.",
      refund:"Обнаружен возврат. Проверь сумму и необходимость корректировки вручную.",
      delivery:"Чек уже оформлен. Проверь доставку покупателю. Повторная выдача не нужна.",
      session:"Не удалось подтвердить сессию ФНС. Проверь вход и оформи этот платёж вручную.",
      unavailable:"Не получилось проверить статус платежа. Сверь его с ЮKassa вручную.",
    }[reason] ?? "Проверь данные платежа и историю чеков вручную.";
    await letter(recipient,"Between — проверь чек",[
      message,"",paymentTime(sale.at),receiptDescription(sale),sale.amount+" ₽",
      "Платёж ЮKassa "+sale.id,"https://lknpd.nalog.ru/sales",
    ].join("\n"));
  }
  await moveSale(key,review,null);
}

async function deliver(raw:string,sale:Sale) {
  if (!sale.uuid || !/^[a-zA-Z0-9-]{6,64}$/.test(sale.uuid)) return notify(raw,sale,"unknown");
  const sending={...sale,attempts:(sale.attempts??0)+1};
  const key=await moveSale(raw,sending,3*minute);
  if (!key) return;
  try {
    await letter(sale.email,"Чек за подписку Between",
      "Спасибо за оплату подписки Between!\n\nВаш чек на "+sale.amount+" ₽\n"+
      "https://lknpd.nalog.ru/api/v1/receipt/"+seller()+"/"+sale.uuid+"/print");
  } catch {
    if (sending.attempts>=5) await notify(key,sending,"delivery");
    else await moveSale(key,sending,minute*2**sending.attempts);
    return;
  }
  await moveSale(key,{...sending,stage:"sent",email:""},null);
}

async function processSale(raw:string,sale:Sale,session:TaxSession) {
  if (sale.stage==="mail") return deliver(raw,sale);
  if (sale.stage==="issuing") return notify(raw,sale,"unknown");
  if (sale.stage==="review") return notify(raw,sale,sale.reason??"review");
  if (sale.stage!=="pending") return;
  if (sale.email.toLowerCase()===session.owner) return notify(raw,sale,"own");
  if (Date.parse(sale.at)<session.since) return notify(raw,sale,"earlier");
  const status=await inspectSale(sale);
  if (status==="unavailable" && (sale.attempts??0)<3) {
    await moveSale(raw,{...sale,attempts:(sale.attempts??0)+1},minute);
    return;
  }
  if (status!=="ready") return notify(raw,sale,status);
  let active:TaxSession;
  try { active=await fresh(session); }
  catch { return notify(raw,sale,"session"); }
  const pending:Sale={...sale,stage:"issuing",attempts:0};
  const key=await moveSale(raw,pending,3*minute);
  if (!key) return;
  let uuid;
  try {
    const result=await taxRequest("income",active.token,{
      operationTime:msk(Date.parse(sale.at)),requestTime:msk(Date.now()),
      paymentType:"ACCOUNT", ignoreMaxTotalIncomeRestriction:false,
      client:{incomeType:"FROM_INDIVIDUAL",displayName:null,inn:null,contactPhone:null},
      services:[{name:receiptDescription(sale),amount:sale.amount,quantity:1}],
      totalAmount:sale.amount,
    });
    uuid=result?.approvedReceiptUuid;
  } catch { return notify(key,pending,"unknown"); }
  if (typeof uuid!=="string" || !/^[a-zA-Z0-9-]{6,64}$/.test(uuid)) return notify(key,pending,"unknown");
  const issued:Sale={...pending,stage:"mail",uuid};
  const recorded=await moveSale(key,issued,0);
  if (recorded) await deliver(recorded,issued);
}

export async function runReceipts() {
  if (!enabled()) return;
  try {
    const redis=getRedis()!;
    const ids=await redis.zrange<string[]>(receiptDue,0,Date.now(),{byScore:true,offset:0,count:6});
    if (!ids.length) return;
    await locked(async()=>{
      const start=Date.now();
      for (const id of ids) {
        if (Date.now()-start>12000) break;
        const score=await redis.zscore(receiptDue,id);
        if (score===null || score>Date.now()) continue;
        const row=await loadSale(id);
        if (!row) {
          console.error("npd_missing");
          await redis.zrem(receiptDue,id);
          continue;
        }
        const session=await current();
        if (!session) break;
        await processSale(row.raw,row.sale,session);
      }
    });
  } catch { console.error("npd_run_failed"); }
}
