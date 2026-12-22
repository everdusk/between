/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS renderer loads the optional canvas package via NODE_PATH. */
// Run from the repo with @napi-rs/canvas 1.2.1 and ffmpeg available (override FFMPEG if needed).
// Run without arguments for the original story, or with --topics for the other scenarios.
const { createCanvas, loadImage, Path2D } = require('@napi-rs/canvas');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const icons = require('lucide-react');
const overview = require('./render-landing-overview.cjs');
const stories = process.argv.includes('--topics')
  ? require('../src/components/landing-topics.json')
  : [require('../src/components/landing-conversation.json')];
let turns, overviewAt, splashAt, end;
const W=360, H=684, fps=20, status=33, bar=20;
const canvas=createCanvas(W*2,H*2);
const ctx=canvas.getContext('2d');
ctx.scale(2,2);
// Dawn's night palette, matching the landing preview and weekly overview.
const ink='#fff5f5', muted='#e2d3df', accent='#e2baff', chrome='#302c43';
const assets={};
const font=(size=16, weight=400)=>{
  ctx.font=size+'px '+(weight>=600?'DemoSemiBold':'DemoRegular')+', "Segoe UI Emoji", sans-serif';
};
function outgoing(x,y,w,h) {
  const gradient=ctx.createLinearGradient(x,y,x+w,y+h*.6);
  gradient.addColorStop(0,'#6764b3');
  gradient.addColorStop(.50,'#77519d');
  gradient.addColorStop(.96,'#8f5aa0');
  return gradient;
}
const measure=s=>ctx.measureText(s).width;
function label(text,x,y,color) {
  ctx.fillStyle=color;
  ctx.fillText(text,x,y);
}
function rect(x,y,w,h,r,color) {
  ctx.beginPath(); ctx.roundRect(x,y,w,h,r); ctx.fillStyle=color; ctx.fill();
}
function icon(name,x,y,width) {
  ctx.drawImage(assets[name],x,y,width,width);
}
async function prepare(){
  const specs={ArrowLeft:ink, EllipsisVertical:ink, Mic:muted, Paperclip:muted, Smile:muted, Wifi:ink, Send:accent, CheckCheck:ink};
  for (const [name,color] of Object.entries(specs)) {
    const svg=renderToStaticMarkup(createElement(icons[name],{size:100,strokeWidth:1.9,color}));
    assets[name]=await loadImage(Buffer.from(svg));
  }
  assets.pet=await loadImage(fs.readFileSync('public/raccoon-rounded.svg'));
  assets.avatar=await loadImage('scripts/landing-bot-avatar.png');
  rect(0,0,W,H,0,'#27283f');
  for(const [x,y,r,tint] of [[W,128,356,'#c879ae3d'],[0,H-80,365,'#528ce03b'],[W,H,280,'#ff99831f']]) {
    const glow=ctx.createRadialGradient(x,y,0,x,y,r);
    glow.addColorStop(0,tint);
    glow.addColorStop(1,tint.slice(0,7)+'00');
    rect(0,0,W,H,0,glow);
  }
  const bg=createCanvas(W*2,H*2);
  bg.getContext('2d').drawImage(canvas,0,0);
  assets.bg=bg;
}
function wrap(text,limit) {
  const lines=[];
  for(const p of text.split('\n')) {
    let line='';
    for(const word of p.split(' ')) {
      if(line && measure(line+' '+word)>limit) {lines.push(line);line=''}
      line+=(line?' ':'')+word;
    }
    lines.push(line);
  }
  return lines;
}
function phoneTime(seconds) {
  return '02:' + String(Math.floor(seconds / 12)).padStart(2, '0');
}
function bubble(text,out,at) {
  font();
  const limit=268;
  const lines=wrap(text,limit);
  const widths=lines.map(measure);
  const extra=out?60:43;
  const last=widths.at(-1)+extra;
  const w=Math.ceil(Math.max(...widths,last>limit?0:last))+24;
  const h=lines.length*21+16+(last>limit?14:0);
  const x=out?W-w-13:13;
  return {at,h,draw(y,t){
    const fill=out?outgoing(x,y,w,h):'#393247';
    ctx.save();
    ctx.shadowColor='#140f243d';ctx.shadowOffsetY=3;ctx.shadowBlur=6;
    rect(x,y,w,h,out?[17,17,4,17]:[17,17,17,4],fill);
    ctx.restore();
    ctx.lineWidth=.7;
    ctx.strokeStyle='#ffe6f22e';
    ctx.stroke();
    ctx.save();ctx.translate(out?x+w:x,y+h);ctx.scale(out?1:-1,1);
    ctx.fillStyle=out?'#8f5aa0':fill;
    ctx.fill(new Path2D('M-5 0 Q1 0 8 0 Q0 -3 0 -12 L-5 -12 Z'));ctx.restore();
    font();lines.forEach((s,i)=>label(s,x+12,y+23+i*21,ink));
    font(11);
    label(phoneTime(at),x+w-(out?58:40),y+h-7,out?ink:muted);
    if(out && t-at>.18) icon('CheckCheck',x+w-26,y+h-19,16);
  }};
}
function sticker(at) {
  return {at,h:95,draw(y,t){
    ctx.save();ctx.translate(78,y+51);ctx.rotate(.06*Math.sin((t-at)*5));
    ctx.drawImage(assets.pet,-66,-41,136,82);
    ctx.translate(-5,15);ctx.scale(1+.05*Math.sin(t*7),1+.05*Math.sin(t*7));
    const heart=new Path2D('M0 22C-55 -10 -15 -33 0 -14C15 -33 55 -10 0 22Z');
    ctx.strokeStyle='white';ctx.lineWidth=3;ctx.stroke(heart);ctx.fillStyle='#ff557c';ctx.fill(heart);
    rect(-14,-13,7,5,2.5,'#ffb4bc');ctx.restore();
  }};
}
const clean=n=>Math.min(1,Math.max(0,n));
const ease=n=>1-(1-clean(n))**3;
function layout(lang) {
  const list=[];
  for(const turn of turns) {
    const {at,reply}=turn;
    const [q,a]=turn[lang];
    list.push(bubble(q,true,at));
    list.push(bubble(a,false,at+reply));
    if(turn.sticker) list.push(sticker(at+reply+1.4));
  }
  return list;
}
function makeSplash(mark) {
  const screen=createCanvas(W*2,H*2);
  const c=screen.getContext('2d');
  c.scale(2,2);
  // Match the night sky and BrandLogo on the app's launch screen.
  const sky=c.createLinearGradient(0,0,W,H);
  sky.addColorStop(0,'#282b46');
  sky.addColorStop(.65,'#473a55');
  sky.addColorStop(1,'#624650');
  c.fillStyle=sky;c.fillRect(0,0,W,H);
  c.save();
  c.scale(W,H);
  const glow=c.createRadialGradient(0,1,0,0,1,.82);
  glow.addColorStop(0,'#344d67');glow.addColorStop(1,'#344d6700');
  c.fillStyle=glow;c.fillRect(0,0,1,1);
  c.restore();
  const size=W*.11, gap=size*.21, markHeight=size*255/232;
  c.font=size+'px DemoSemiBold';
  c.letterSpacing=(-size*.035)+'px';
  const word='Between';
  const metrics=c.measureText(word);
  const left=(W-size-gap-metrics.width)/2;
  c.drawImage(mark,left,(H-markHeight)/2,size,markHeight);
  c.fillStyle='#fff5f5';
  c.fillText(word,left+size+gap,(H+metrics.actualBoundingBoxAscent-metrics.actualBoundingBoxDescent)/2);
  return screen;
}
function frame(t,lang,list,drawOverview) {
  if(t>=splashAt) {
    const fadeIn=clean((t-splashAt)/.35);
    const fadeOut=clean((end-t-1/fps)/.3);
    if(fadeIn<1) app(t,lang,list,drawOverview);
    if(fadeOut<1) chat(0,lang,list);
    ctx.save();
    ctx.globalAlpha=Math.min(fadeIn,fadeOut);
    ctx.drawImage(assets.splash,0,0,W,H);
    ctx.restore();
  } else if(t>=overviewAt) app(t,lang,list,drawOverview);
  else chat(t,lang,list);
}
function app(t,lang,list,drawOverview) {
  const elapsed=t-overviewAt;
  const progress=ease((elapsed-.24)/.64);
  if(progress<1) {
    chat(overviewAt-.05,lang,list);
    const touch=clean(elapsed/.4);
    rect(8,H-bar-40,78,31,16,'#302c4377');
    ctx.save();
    ctx.globalAlpha=1-touch;
    const r=6+touch*26;
    rect(49-r,H-bar-24-r,2*r,2*r,r,'#ffffffaa');
    ctx.restore();
    rect(0,status,W,H-status,0,'rgba(9,12,24,'+progress*.5+')');
  }
  ctx.save();
  ctx.translate(0,(H-status)*(1-progress));
  ctx.beginPath();ctx.roundRect(0,status,W,H-status,18*(1-progress));ctx.clip();
  drawOverview(ctx,elapsed);
  ctx.restore();
  statusBar(t,progress>.6?'#262941':chrome);
}
function statusBar(t,color) {
  rect(0,0,W,status,0,color);
  font(14,650);
  label(phoneTime(t),25,22,'white');
  rect(W/2-6.5,10,13,13,7,'#0b1118');
  rect(W/2-3,13,6,6,3,'#182431');
  rect(W/2-1,14,2,2,1,'#34445c');
  for(let i=0;i<4;i++) rect(267+i*4,20-i*3,3,3+i*3,1,'white');
  icon('Wifi',287,9,16);
  rect(308,11,23,11,3,'#ffffffaa');
  rect(309,12,21,9,2,color);
  rect(310,13,16,7,1.5,'white');
  rect(332,14,2,5,1,'#ffffffcc');
}
function chat(t,lang,list) {
  const en=lang==='en';
  const next=turns.find(row=>row.at>t);
  const turn=turns.findLast(row=>row.at<=t);
  const typing=t>turn.at+.25 && t<turn.at+turn.reply;
  const draft=next?.[lang][0]||'';
  const duration=Math.min(2.1,.55+draft.length/97);
  const fraction=next?clean(1-(next.at-t-.12)/duration):0;
  const letters=Array.from(draft);
  const partial=letters.slice(0,Math.floor(letters.length*(fraction+.018*Math.sin(16*fraction)*Math.sin(Math.PI*fraction)))).join('');
  font();
  const inputLines=wrap(partial,191).slice(-3);
  const collapse=turn.at>0 && t-turn.at<.24
    ? (1-ease((t-turn.at)/.24))*(Math.min(wrap(turn[lang][0],191).length,3)-1)
    : 0;
  const base=H-bar;
  const inputY=base-49-Math.round(20*(inputLines.length-1+collapse));
  ctx.drawImage(assets.bg,0,0,W,H);
  ctx.save();ctx.beginPath();ctx.rect(0,status+56,W,inputY-status-56);ctx.clip();
  let bottom=inputY-8;
  for(const m of [...list].reverse()) {
    if(t<m.at) continue;
    const p=m.at===0?1:ease((t-m.at)/.24);
    ctx.globalAlpha=p;
    m.draw(Math.round(bottom-m.h+(1-p)*12),t);
    bottom-=(m.h+8)*p;
    if(bottom<status+56) break;
  }
  ctx.globalAlpha=1;
  if(bottom>status+56) {
    font(12.5,600);
    const title=en?'Tuesday':'Вторник';
    const w=measure(title);
    rect((W-w)/2-11,bottom-32,w+22,23,12,'#19192c99');
    label(title,(W-w)/2,bottom-16,'#fff');
  }
  ctx.restore();
  rect(0,0,W,status+56,0,chrome);
  rect(0,status+55,W,1,0,'#ffe6f21c');
  statusBar(t,chrome);
  ctx.save();
  ctx.translate(0,status);
  icon('ArrowLeft',13,17,23);
  ctx.save();
  ctx.beginPath();ctx.arc(68,28,20,0,Math.PI*2);ctx.clip();
  ctx.drawImage(assets.avatar,48,8,40,40);
  ctx.lineWidth=1.5;ctx.strokeStyle='#d3b7ff55';ctx.stroke();
  ctx.restore();
  font(16,600);label('Between',99,24,'#fff');
  font(13);
  if(typing) {
    for(let i=0;i<3;i++) rect(99+i*5,39-Math.max(0,Math.sin(t*9-i))*3,3.8,3.8,2,accent);
    label(en?'typing…':'печатает…',119,42,accent);
  } else label(en?'AI bot':'ИИ-бот',99,42,muted);
  icon('EllipsisVertical',W-32,17,22);
  ctx.restore();
  rect(0,inputY,W,H-inputY,0,chrome);
  rect(0,inputY,W,1,0,'#ffe6f224');
  rect(8,base-40,78,31,16,outgoing(8,base-40,78,31));
  font(13.5,600);
  label('Between',47-measure('Between')/2,base-20,ink);
  icon('Paperclip',94,base-36,22);
  font();
  if(partial) {
    inputLines.forEach((line,i)=>label(line,124,inputY+29+i*20,ink));
    rect(125+measure(inputLines.at(-1)),base-34,1.6,20,0,accent);
    icon('Send',326,base-36,23);
  } else {
    label(en?'Message…':'Сообщение…',124,base-19,'#beb5ca');
    icon('Smile',290,base-36,23);icon('Mic',325,base-36,23);
  }
  rect(W/2-56,H-10,112,4,2,ink);
}
async function render(lang, story) {
  ({turns, overviewAt, splashAt, duration:end} = story);
  const drawOverview=await overview(lang, story[lang]?.notes);
  const list=layout(lang);
  assets.splash=makeSplash(await loadImage(fs.readFileSync('public/between-raccoon-mark.svg')));
  const dest='public/landing/between-chat-'+(story.slug ? story.slug+'-' : '')+lang;
  if(process.argv.includes('--preview')) {
    for(const n of [1,6,11,turns[3].at-.3,overviewAt-11,overviewAt-.5,overviewAt+.55,overviewAt+6.6]){
      frame(n,lang,list,drawOverview);
      fs.writeFileSync(process.env.TEMP+'/check-'+(story.slug||'breakup')+'-'+lang+'-'+n+'.png',canvas.toBuffer('image/png'));
    }
    return;
  }
  frame(6,lang,list);
  fs.writeFileSync(dest+'.webp',canvas.toBuffer('image/webp',92));
  const encoder=spawn(process.env.FFMPEG||'ffmpeg',[
    '-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',(W*2)+'x'+(H*2),
    '-r',String(fps),'-i','pipe:0','-an','-vcodec','libx264','-threads','4','-preset','veryfast','-crf',story.slug ? '22' : '16',
    '-pix_fmt','yuv420p','-g',String(fps*2),'-force_key_frames',[...turns.map(turn=>turn.at),overviewAt,splashAt].join(','),
    '-movflags','+faststart',dest+'.mp4'
  ],{stdio:['pipe','ignore','inherit'],windowsHide:true});
  const done=once(encoder,'close');
  for(let n=0;n<end*fps;n++) {
    frame(n/fps,lang,list,drawOverview);
    if(!encoder.stdin.write(Buffer.from(canvas.data()))) await once(encoder.stdin,'drain');
  }
  encoder.stdin.end();
  const [code]=await done;
  if(code) throw new Error('Encoder exited '+code);
  console.log(dest,fs.statSync(dest+'.mp4').size);
}
prepare().then(async()=>{
  for (const story of stories) {
    await render('ru', story);
    await render('en', story);
  }
});
