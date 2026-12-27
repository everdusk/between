import { adFields, fields, dimensions } from "./audience-model";
import { adLabels, segmentLabels, type Filters, type summarize } from "./audience-report";

type Report = ReturnType<typeof summarize>;
const esc = (s:string) => s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

export function audienceCsv(report: Report) {
  const csv = (row:string[]) => row.map(cell => '"' + cell.replaceAll('"','""') + '"').join(";");
  return "\uFEFF" + [
    ...report.cards.map(csv),
    ...report.tables.flatMap(t=>["",csv([t.title]),csv([t.caption]),csv(t.columns),...t.rows.map(csv)]),
  ].join("\r\n");
}

const style = `
*{box-sizing:border-box}body{margin:0;background:#f3f6f2;color:#152f2b;font:15px/1.5 system-ui,sans-serif}
main{width:min(1140px,94%);margin:38px auto 70px}
header,.actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between}
header b,small{font-size:12px;color:#35695d;font-weight:650;letter-spacing:.04em}
h1{font-size:clamp(28px,4vw,42px);line-height:1.15;letter-spacing:-.04em;margin:8px 0}
h2{font-size:20px;margin:0 0 5px}p{color:#516a61;margin:4px 0 14px;font-size:14px}
a{color:#10614d}section,form,article{background:white;border:1px solid #dfe7df;border-radius:18px;padding:22px;margin-top:16px}
.grid,.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(164px,1fr));gap:12px}
.stats{gap:9px}article{padding:16px}article strong{display:block;font-size:30px;font-weight:650;letter-spacing:-.03em}
article:first-child{background:#124f42;color:white}article:first-child small{color:#cfeddf}
article.alert{background:#fff0eb;border-color:#e5816b;color:#872d19}
input:not([type=checkbox]),select,button{display:block;min-width:0;width:100%;font:inherit;border:1px solid #c8d8d1;padding:9px;border-radius:9px;color:inherit;background:white}
label{font-size:14px;font-weight:500;display:block}input,select{margin-top:5px;accent-color:#13644d}
button{font-weight:600;cursor:pointer;width:auto;background:#125945;color:white;border:0;padding:10px 20px}
button[value=csv]{background:#e5f1eb;color:#125945;margin-left:auto}
details{margin:20px 0;border-block:1px solid #e6ede7;padding:15px 0}
summary{font-weight:650;cursor:pointer}fieldset{border:0;min-width:0;margin:6px 0;padding:0}
legend{font-weight:650;margin-bottom:5px;font-size:14px}fieldset label{display:flex;align-items:flex-start;gap:6px;padding:3px 0}
.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:right;border-top:1px solid #e3ebe6;padding:11px 9px;white-space:nowrap}
th{font-size:13px;font-weight:600;color:#506960;background:#f6faf7}
th:first-child,td:first-child{text-align:left;white-space:normal;min-width:135px}
tbody tr:hover{background:#f6faf7}aside{font-size:14px;margin:16px 0;padding:14px 18px;background:#e4efe8;border-radius:12px}
@media(max-width:600px){main{margin-top:18px}.grid,.stats{grid-template-columns:1fr 1fr}
section,form,article{padding:13px}button[value=csv]{margin-left:0}th,td{font-size:13px}article strong{font-size:24px}}
`;
export function page(body: string) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Аудитория · Between</title><style>${style}</style></head><body><main>
<header><div><b>BETWEEN &nbsp; / &nbsp; FEELBETWEEN.APP</b><h1>Кто приходит в бот</h1></div>
<small>Закрытый отчёт · по Москве</small></header>${body}</main></body></html>`;
}

export function audiencePage(filters: Filters, report: Report) {
  function option(value:string,label:string,selected:boolean) {
    return `<option value="${esc(value)}" ${selected?"selected":""}>${esc(label)}</option>`;
  }
  return page(`<p>Запуски с подтверждённой меткой нового лендинга. Один человек в разных мессенджерах учитывается отдельно.</p>
<form action="/audience" method="post">
<div class="grid"><label>Дата запуска<select name="days">${[1,7,14,30].map(n=>option(String(n),n===1?"Сегодня":n+" дней",filters.days===n)).join("")}</select></label>
<label>Мессенджер<select name="channel"><option value="">Оба</option>${option("telegram","Telegram",filters.channel==="telegram")}${option("max","MAX",filters.channel==="max")}</select></label>
<label>Источник<select name="source"><option value="">Все визиты</option>${option("direct","С yclid",filters.direct)}</select></label>
<label>Расход за выборку, ₽<input name="spend" inputmode="decimal" placeholder="Из Директа" value="${filters.spend||""}"></label></div>
<div class="grid" style="margin-top:12px">${adFields.map(f=>`<label>${adLabels[f]}<input name="${f}" placeholder="ID" inputmode="numeric" pattern="[1-9][0-9]{0,19}" value="${esc(filters.tags[f]??"")}"></label>`).join("")}</div>
<details ${Object.keys(filters.rules).length?"open":""}><summary>Кого считать подходящим лидом</summary>
<p>Нужен первый запрос и совпадение по каждому выбранному вопросу. Внутри вопроса достаточно любого отмеченного ответа. Оплата не обязательна.</p>
<div class="grid">${fields.map(f=>`<fieldset><legend>${segmentLabels[f]}</legend>${Object.entries(dimensions[f]).map(([code,label])=>`<label><input type="checkbox" name="${f}" value="${code}" ${filters.rules[f]?.includes(code)?"checked":""}>${esc(label)}</label>`).join("")}</fieldset>`).join("")}</div></details>
<div class="actions"><button type="submit">Пересчитать</button><a href="/audience">Сбросить</a><button type="submit" name="download" value="csv">Скачать CSV</button></div>
</form>
<div class="stats">${report.cards.map(([label,val,note])=>`<article${label==="Были сбои" && Number(val)>0?' class="alert"':""}>${esc(label)}<strong>${esc(val)}</strong><small>${esc(note)}</small></article>`).join("")}</div>
<aside>Расход вводится вручную за выбранный период и источник. Для защиты приватности группы меньше 10 человек и доли, раскрывающие малые группы, скрыты. Прочерк означает, что показатель не рассчитан или скрыт.</aside>
${report.tables.map(t=>`<section><h2>${esc(t.title)}</h2><p>${esc(t.caption)}</p>${t.rows.length?`<div class="scroll"><table><thead><tr>${t.columns.map(c=>"<th>"+esc(c)+"</th>").join("")}</tr></thead><tbody>${t.rows.map(row=>"<tr>"+row.map(c=>"<td>"+esc(c)+"</td>").join("")+"</tr>").join("")}</tbody></table></div>`:"<p>Пока недостаточно данных для разбивки.</p>"}</section>`).join("")}
<aside>Статистика доступна за последние 30 дней с момента подключения. Этапы, возвраты и оплаты относятся к дате запуска. Возврат означает новое сообщение после знакомства в другой календарный день. На свежих данных у пользователя было меньше времени на возврат и оплату.</aside>`);
}
