/* eslint-disable @typescript-eslint/no-require-imports -- Offline video renderer. */
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const icons = require('lucide-react');
const load = require('jiti').createJiti(__filename, {fsCache:false});
const { buildWeekSpectrum, feelingGradient, spectrumTimeSummary } = load('../src/lib/spectrum.ts');
const { ru } = load('../src/lib/messages/ru.ts');
const { en } = load('../src/lib/messages/en.ts');

// A synthetic week ending on the Tuesday of the conversation, with three paired check-ins.
const feelings = ['радость','спокойно','усталость','грусть','тревожно','напряжение','злость'];
const names = ['feelingJoy','feelingCalm','feelingTired','feelingSadness','feelingAnxious','feelingTension','feelingAnger'];
const days = Array.from({length:7}, (_,i) => '2026-12-0'+(i+2));
const entries = [[1,5,4],[1,2],[5,6,3],[0,1],[1,3],[4,0,2],[0,3]].flatMap((values,i) =>
  values.map((value,j) => ({
    date: days[i], id: i+'-'+j, feelings:[feelings[value]],
    createdAt: days[i]+'T'+(i===6?['01','02']:['09','15','21'])[j]+':00',
    source: [0,1,4].includes(i) ? 'checkin' : 'chat',
    slot: j===0 ? 'morning' : j===values.length-1 ? 'evening' : 'day',
  })));
const spectrum = buildWeekSpectrum(days, entries);
const observations = [
  {
    ru:'Вас повысили. Первым, кому захотелось об этом рассказать, был бывший муж.',
    en:'When you got promoted, the first person you wanted to call was your ex.',
    ids:['5-0','5-1','6-0','6-1'],
  },
  {
    ru:'Вы скучаете по его шуткам, но не по ночам, когда ждали звука ключей в замке.',
    en:'You miss his jokes, but not the nights you spent waiting for the sound of his keys in the lock.',
    ids:['2-0','2-2','6-1'],
  },
];
const W=360, H=684, top=85, dock=601;
const white='#fff9ff', muted='#e0d9eb', edge='#fff6ff40';
const gradients = feelings.map(name=>{
  const g=feelingGradient(name);
  return [g.color,g['--feeling-gradient-end']];
});
function surface(height) {
  const c=createCanvas(W*2,height*2);
  const ctx=c.getContext('2d');
  ctx.scale(2,2);
  return ctx;
}
async function overview(lang, summaries) {
  const t=lang==='ru'?ru:en;
  const images={};
  const tabs=['Waves','PenLine','Bookmark','CircleUser'];
  const labels=[t.deskOverview,t.deskEntries,t.deskPersonal,t.accountOpen];
  const tabWidth=W/tabs.length;
  for(const name of [...tabs,'EllipsisVertical','X','Download','ChevronDown']) {
    const svg=renderToStaticMarkup(createElement(icons[name],{size:80,strokeWidth:1.75,color:white}));
    images[name]=await loadImage(Buffer.from(svg));
  }
  for(const weight of ['Regular','SemiBold']) GlobalFonts.registerFromPath('public/fonts/Manrope-'+weight+'.ttf','Demo'+weight);
  const background=surface(H);
  const content=surface(1100);
  const chrome=surface(H);
  let c=background;
  function box(x,y,w,h,r,fill,border) {
    c.beginPath();c.roundRect(x,y,w,h,r);
    c.fillStyle=fill;c.fill();
    if(border){c.strokeStyle=border;c.lineWidth=1;c.stroke();}
  }
  function text(str,x,y,size,bold=false,color=white,center=false) {
    c.font=size+'px '+(bold?'DemoSemiBold':'DemoRegular');
    c.fillStyle=color;c.textAlign=center?'center':'left';c.fillText(str,x,y);
    return c.measureText(str).width;
  }
  function paragraph(str,x,y,width,size,leading,bold=false) {
    c.font=size+'px '+(bold?'DemoSemiBold':'DemoRegular');
    let line='';
    for(const word of str.split(' ')) {
      if(line && c.measureText(line+' '+word).width>width){
        text(line,x,y,size,bold);y+=leading;line='';
      }
      line+=(line?' ':'')+word;
    }
    text(line,x,y,size,bold);
    return y;
  }
  function gradient(y,h,...colors) {
    const g=c.createLinearGradient(0,y,W,y+h);
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));
    return g;
  }
  function glow(x,y,r,color) {
    const g=c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
    box(0,0,W,H,0,g);
  }
  function strip(i,x,y,w,h,r) {
    const g=c.createLinearGradient(x,0,x+w,0);
    g.addColorStop(0,gradients[i][0]);g.addColorStop(1,gradients[i][1]);
    c.save();c.shadowColor=gradients[i][0];c.shadowBlur=6;
    box(x,y,w,h,r,g);c.restore();
  }
  box(0,0,W,H,0,gradient(0,H,'#242840','#433650','#413348'));
  glow(12,586,310,'#37617db0');
  glow(333,472,232,'#fb817a99');
  glow(137,631,194,'#ffb38b70');
  glow(271,144,240,'#98588946');
  c=content;
  const range=lang==='ru'?['25 нояб. – 1 дек.','2–8 дек.','9–15 дек.']:['Nov 25 – Dec 1','Dec 2–8','Dec 9–15'];
  box(120,17,120,44,21,'#ffffff08','#ffffff55');
  range.forEach((s,i)=>text(s,60+120*i,44,i===0?12:14,true,i===1?white:muted,true));
  const card=(y,h)=>box(16,y,328,h,24,gradient(y,h,'#ffffff22','#bd98e51a','#ffffff18'),edge);
  const specTop=80;
  card(specTop,369);
  text(t.spectrumLabel,35,124,16,true);
  box(287,99,38,38,19,'#17152a44',edge);
  c.drawImage(images.Download,298,110,16,16);
  paragraph(spectrumTimeSummary(entries,key=>t[key]),35,163,290,21,26,true);
  let x=35, y=210;
  const unit=(290-(spectrum.shares.length-1)*4)/spectrum.feelingTotal;
  for(const {feeling,count} of spectrum.shares){
    strip(feelings.indexOf(feeling),x,y,unit*count,10,5);
    x+=unit*count+4;
  }
  x=35;y+=29;
  for(const {feeling,count} of spectrum.shares){
    const i=feelings.indexOf(feeling);
    const name=t[names[i]];
    c.font='12px DemoSemiBold';
    if(x+c.measureText(name).width+29>325){x=35;y+=19;}
    strip(i,x,y-8,8,8,4);
    x+=13;
    x+=text(name,x,y,12,true)+5;
    x+=text(String(count),x,y,12,true,muted)+10;
  }
  const weekdays=lang==='ru'?['ср','чт','пт','сб','вс','пн','вт']:['Wed','Thu','Fri','Sat','Sun','Mon','Tue'];
  spectrum.days.forEach(({slices},i)=>{
    const x=36+i*43;
    box(x,293,30,96,14,'#1c173c70',i===6?'#ffffff65':undefined);
    const h=(88-2*(slices.length-1))/slices.length;
    slices.forEach((s,j)=>strip(feelings.indexOf(s.feelings[0]),x+4,297+j*(h+2),22,h,Math.min(10,h/2)));
    text(weekdays[i],x+15,407,11,true,i===6?white:muted,true);
    text(String(i+2),x+15,422,11,true,muted,true);
  });
  const reviewTop=465;
  const details=surface(600);
  c=details;
  text(t.reviewWeek,35,37,15.8,true);
  y=56;
  for(const [index,observation] of observations.entries()){
    box(35,y,290,1,0,edge);
    c.drawImage(images.ChevronDown,306,y+20,16,16);
    y=paragraph(summaries?.[index] ?? observation[lang],41,y+30,250,15,23)+25;
    const notes=entries.filter(item=>observation.ids.includes(item.id));
    x=41;
    for(const mood of new Set(notes.flatMap(note=>note.feelings))){
      strip(feelings.indexOf(mood),x,y-8,6,9,3);x+=9;
    }
    text(notes.length+(lang==='ru'?' записи':' entries'),x+5,y,12,true,muted);
    y+=26;
  }
  c=content;
  card(reviewTop,y+7);
  c.drawImage(details.canvas,0,reviewTop,W,600);
  const scrollDistance=reviewTop+y+7+19-(dock-top);
  c=chrome;
  box(0,33,W,52,0,'#262941');
  text('Between - Therapy Compan…',17,65,16,true);
  c.drawImage(images.EllipsisVertical,284,49,20,20);
  c.drawImage(images.X,325,49,20,20);
  box(0,dock,W,H-dock,0,gradient(dock,78,'#423952','#59445b','#594358'));
  box(0,dock,W,1,0,edge);
  box(5,dock+6,tabWidth-10,48,17,'#ffffff10','#ffffff61');
  tabs.forEach((name,i)=>{
    const mid=tabWidth*(i+.5);
    c.drawImage(images[name],mid-9,dock+12,18,18);
    text(labels[i],mid,dock+45,10.8,true,white,true);
  });
  box(124,H-10,112,4,2,white);
  return (ctx,seconds)=>{
    const progress=Math.min(1,Math.max(0,(seconds-3.85)/2.45));
    const offset=scrollDistance*(1-Math.cos(Math.PI*progress))/2;
    ctx.drawImage(background.canvas,0,0,W,H);
    ctx.drawImage(content.canvas,0,top-offset,W,1100);
    ctx.drawImage(chrome.canvas,0,0,W,H);
  };
}
module.exports=overview;
