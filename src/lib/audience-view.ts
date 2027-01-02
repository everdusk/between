import { adFields, fields, dimensions } from "./audience-model";
import { adLabels, segmentLabels, type Filters, type summarize } from "./audience-report";

type Report = ReturnType<typeof summarize>;
const esc = (s:string) => s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

const funnelColumns = ["Этап", "Дошли", "От запусков", "С прошлого шага", "Не перешли"];
const funnelNote = "Онбординг завершён при показе пейвола. Вводный ответ не расходует бесплатные ответы. Автопродления в оплату не входят.";

const skipNote = "* У части людей нет отметки о предыдущем шаге. Для конверсии считаем только тех, у кого есть обе отметки.";

function funnelView(funnel: Report["funnel"]) {
  const { total, paywalls, rate, overview, full } = funnel;
  const title = '<h2 id="funnel-title">Воронка онбординга</h2>';
  if (!total) return `<section>${title}<p>По выбранным условиям нет запусков бота. Проверьте период и фильтры.</p></section>`;
  function chart(points: typeof full, mode: string) {
    const width = (n: number) => 100*n/total;
    const rows = points.map(({label,n,share,conversion,lost,skipped},i) => {
      const next = points[i+1];
      const isWall = i === points.length-2;
      const stage = isWall ? ' class="wall"' : i === points.length-1 ? ' class="purchase"' : "";
      const band = next && n ? `<i aria-hidden="true" style="--w:${width(n)}%;--next:${width(next.n)}%"></i>` : "";
      return `<tr${stage}>
        <th scope="row"><span class="index" aria-hidden="true">${String(i+1).padStart(2,"0")}</span>${esc(label)}${skipped?" *":""}</th>
        <td class="volume">${n}</td>
        <td class="share"><div class="track"><b style="width:${width(n)}%"></b>${band}</div><span>${share}</span></td>
        <td class="conversion">${conversion}</td>
        <td class="lost">${Number(lost)>0 ? `<strong>−${lost}</strong>` : lost}</td>
      </tr>`;
    }).join("");
    return `<div class="${mode}"><table aria-label="${mode==="overview"?"Основные этапы":"Все этапы"} воронки">
      <thead><tr>${funnelColumns.map(c=>`<th scope="col">${c}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody></table>
      ${points.some(p=>p.skipped)?`<p>${skipNote}</p>`:""}</div>`;
  }
  return `<section class="funnel" aria-labelledby="funnel-title">
    <div class="funnel-top"><div>${title}<p>Дошли до пейвола <b>${paywalls} из ${total}</b> <span class="rate">${rate}</span></p></div>
      <fieldset class="modes"><legend>Детализация воронки</legend>
        <label><input type="radio" name="detail" value="brief" checked>Основные этапы</label>
        <label><input type="radio" name="detail" value="full">Все шаги</label>
      </fieldset>
    </div>
    ${chart(overview,"overview")}${chart(full,"full")}
    <details><summary>Как читать воронку</summary>
    <p>${funnelNote} Учитываем отправку ответов, прочтение неизвестно. Для старых диалогов используем также счётчики пробного периода.</p>
    <p>Ширина полосы показывает долю от всех запусков. В колонке «С прошлого шага» — доля тех, кто дошёл до текущего этапа среди участников предыдущего видимого шага. «Не перешли» показывает, сколько из них пока не дошли до этого этапа. Человек может вернуться позже.</p>
    </details>
  </section>`;
}

export function audienceCsv(report: Report) {
  const csv = (row:string[]) => row.map(cell => '"' + cell.replaceAll('"','""') + '"').join(";");
  return "\uFEFF" + [
    ...report.cards.map(csv),
    "",csv(["Воронка онбординга"]),csv([funnelNote]),csv(funnelColumns),
    ...report.funnel.full.map(r=>csv([r.label+(r.skipped?" *":""),String(r.n),r.share,r.conversion,r.lost])),
    ...(report.funnel.full.some(p=>p.skipped) ? [csv([skipNote])] : []),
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
.funnel{padding:24px 26px 0;--accent:#117664;--pale:#cdece1;--band:18px}
.funnel-top{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:20px}
.funnel h2{font-size:23px;letter-spacing:-.03em}.funnel p{margin:6px 0 0}.funnel p b{color:#152f2b}
.rate{display:inline-block;padding:2px 9px;margin-left:4px;border-radius:20px;background:#dff5e9;color:#095945;font-weight:700}
.modes{display:flex;align-items:center;border:0;border-radius:12px;padding:4px;background:#edf3f0;margin:0}
.modes label{position:relative;padding:7px 14px;cursor:pointer;border-radius:9px;font-size:13px;font-weight:650;color:#49635b}
.modes input,.modes legend{position:absolute;width:1px;height:1px;opacity:0}
.modes label:has(:checked){background:white;color:#134e41;box-shadow:0 1px 5px #143d3421}
.modes label:focus-within{outline:2px solid #228171;outline-offset:1px}
.funnel .full,.funnel:has([value=full]:checked) .overview{display:none}
.funnel:has([value=full]:checked) .full{display:block}
.funnel table{table-layout:fixed;border-collapse:separate;border-spacing:0}
.funnel th,.funnel td{padding:0 8px;white-space:normal;line-height:1.25}
.funnel thead th{padding-block:12px;background:none;border:0;color:#58726b}
.funnel th:first-child{width:24%;min-width:0;padding-left:0}
.funnel thead th:nth-child(2){width:8%}.funnel thead th:nth-child(4){width:16%}.funnel thead th:last-child{width:12%}
.funnel tbody th{background:none;font-size:14px;color:inherit;font-weight:550}
.funnel tbody tr{height:48px}
.index{display:inline-block;color:#61776f;font-size:11px;width:28px;letter-spacing:.03em}
.volume{font-weight:700;font-size:17px}
.funnel .share{position:relative;color:#4c645e;font-size:14px}
.track{position:absolute;inset:50% 76px auto 10px;transform:translateY(-50%);height:var(--band);border-radius:5px;background:#edf4f1}
.track b{display:block;height:100%;margin:auto;background:var(--accent);border-radius:4px;position:relative;z-index:1}
.track i{position:absolute;inset:calc(100% - 3px) 0 auto;height:36px;background:var(--pale);clip-path:polygon(calc((100% - var(--w))/2) 0,calc((100% + var(--w))/2) 0,calc((100% + var(--next))/2) 100%,calc((100% - var(--next))/2) 100%)}
.conversion{font-weight:600}.lost{color:#637870}.lost strong{font-size:13px;color:#a33f24;background:#fff0e8;padding:3px 9px;border-radius:7px}
.wall{--accent:#6152ad;--pale:#e6e1fa;background:#f6f4ff;color:#4f408d}.wall th:first-child{border-radius:10px 0 0 10px}.wall td:last-child{border-radius:0 10px 10px 0}
.wall .track,.purchase .track{background:#e8e5f5}.purchase{--accent:#42357d}
.funnel details{border-bottom:0;margin:10px 0 0;color:#526c62;font-size:13px}
.funnel details p{max-width:84ch}
@media(max-width:940px){
.funnel{padding:16px 14px 0}.funnel td,.funnel th{padding-inline:4px;font-size:13px}
.funnel thead th{font-size:12px}.funnel th:first-child{width:26%}.funnel thead th:nth-child(2){width:10%}
.funnel thead th:last-child{width:14%}.track{right:60px}.index{display:none}
}
@media(max-width:700px){
.funnel h2{font-size:21px}.modes{width:100%}.modes label{flex:1 0 auto;text-align:center;padding:7px 6px}
.funnel-top{margin-bottom:5px}.funnel tbody tr{position:relative;height:auto}
.funnel tbody th,.funnel td{padding-block:12px 19px;font-size:12px;overflow-wrap:anywhere}
.funnel thead th{font-size:11px;padding-inline:1px;overflow-wrap:anywhere}
.funnel th:first-child{width:30%;padding-left:0}.funnel thead th:nth-child(2){width:13%}
.funnel thead th:nth-child(4){width:21%}.funnel thead th:last-child{width:16%}
.funnel .share{position:static;font-size:12px}.track{inset:auto 0 6px;height:5px;transform:none}.track b{margin:0}.track i{display:none}
.lost strong{font-size:12px;padding:2px 5px}
}
@media(max-width:380px){.funnel{padding:13px 9px 0}.funnel td,.funnel thead th,.funnel tbody th{font-size:11px;padding-inline:1px}.funnel .share{font-size:11px}}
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
  return page(`<p>Запуски с подтверждённой меткой feelbetween.app. Один человек в разных мессенджерах учитывается отдельно.</p>
<form action="/audience" method="post">
<div class="grid"><label>Дата запуска<select name="days">${option("yesterday","Вчера",filters.days==="yesterday")}${[1,7,14,30].map(n=>option(String(n),n===1?"Сегодня":n+" дней",filters.days===n)).join("")}</select></label>
<label>Мессенджер<select name="channel"><option value="">Оба</option>${option("telegram","Telegram",filters.channel==="telegram")}${option("max","MAX",filters.channel==="max")}</select></label>
<label>Источник<select name="source"><option value="">Все источники</option>${option("direct","Директ · с yclid",filters.direct)}</select></label>
<label>Расход за выборку, ₽<input name="spend" inputmode="decimal" placeholder="Из Директа" value="${filters.spend||""}"></label></div>
<div class="grid" style="margin-top:12px">${adFields.map(f=>`<label>${adLabels[f]}<input name="${f}" placeholder="ID" inputmode="numeric" pattern="[1-9][0-9]{0,19}" value="${esc(filters.tags[f]??"")}"></label>`).join("")}</div>
<details ${Object.keys(filters.rules).length?"open":""}><summary>Кого считать подходящим лидом</summary>
<p>Нужен первый запрос и совпадение по каждому выбранному вопросу. Внутри вопроса достаточно любого отмеченного ответа. Оплата не обязательна.</p>
<div class="grid">${fields.map(f=>`<fieldset><legend>${segmentLabels[f]}</legend>${Object.entries(f==="topic" ? report.topicOptions : dimensions[f]).map(([code,label])=>`<label><input type="checkbox" name="${f}" value="${code}" ${filters.rules[f]?.includes(code)?"checked":""}>${esc(label)}</label>`).join("")}</fieldset>`).join("")}</div></details>
<div class="actions"><button type="submit">Пересчитать</button><a href="/audience">Сбросить</a><button type="submit" name="download" value="csv">Скачать CSV</button></div>
</form>
<div class="stats">${report.cards.map(([label,val,note])=>`<article${label==="Были сбои" && Number(val)>0?' class="alert"':""}>${esc(label)}<strong>${esc(val)}</strong><small>${esc(note)}</small></article>`).join("")}</div>
${funnelView(report.funnel)}
<aside>Расход вводится вручную за выбранный период и источник. Общие категории первых запросов видны за 30 дней без фильтров только здесь. В CSV и подробных разбивках группы меньше 10 человек скрыты. Прочерк означает, что показатель не рассчитан или скрыт.</aside>
${[...report.overview,...report.tables.filter(t=>!report.overview.length || t.rows.length || (t.title!==segmentLabels.topic && t.title!==segmentLabels.need && t.title!==segmentLabels.goal))].map(t=>`<section><h2>${esc(t.title)}</h2><p>${esc(t.caption)}</p>${t.rows.length?`<div class="scroll"><table><thead><tr>${t.columns.map(c=>"<th>"+esc(c)+"</th>").join("")}</tr></thead><tbody>${t.rows.map(row=>"<tr>"+row.map(c=>"<td>"+esc(c)+"</td>").join("")+"</tr>").join("")}</tbody></table></div>`:"<p>Пока недостаточно данных для разбивки.</p>"}</section>`).join("")}
<aside>Статистика доступна за последние 30 дней с момента подключения. Этапы, возвраты и оплаты относятся к дате запуска. Возврат означает новое сообщение после знакомства в другой календарный день. На свежих данных у пользователя было меньше времени на возврат и оплату.</aside>`);
}
