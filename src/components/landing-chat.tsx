"use client";

import { Timer, Check, CheckCheck, HeartCrack, MessagesSquare, Pause, Play, Speech, Waves } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import breakup from "./landing-conversation.json";
import topics from "./landing-topics.json";
import "./landing-chat.css";

const stories = [{
  ...breakup,
  slug: "",
  analysisAt: breakup.turns[5].at,
  ru: {
    topic: "Расставание",
    quote: "Сама ушла, а теперь хочу ему позвонить.",
    support: "Хочется позвонить бывшему. Between выслушает и спросит, что случилось сегодня.",
    method: "Проверяете мысль",
    work: "«Если скучаю, значит, зря ушла?» Between предлагает вспомнить, как вам жилось вместе.",
    entry: "Скучаешь по его шуткам, но не по ночам, когда ждала звука ключей в замке.",
  },
  en: {
    topic: "Breakup",
    quote: "I left him. Now I want to call him.",
    support: "You got promoted. Your ex is the first person you want to tell. Between listens to what makes him special.",
    method: "Examine a thought",
    work: "Do you miss him or want to get back together? Between asks what living together felt like.",
    entry: "You miss his jokes, but not the nights you spent waiting to hear his keys in the lock.",
  },
}, ...topics];
const icons = [HeartCrack, Waves, Speech, MessagesSquare, Timer];

function clock(value: number) {
  return Math.floor(value / 60) + ":" + String(Math.floor(value % 60)).padStart(2, "0");
}

function start(video: HTMLVideoElement) {
  void video.play().catch(error => {
    if (error.name === "NotAllowedError") video.dataset.tap = "true";
  });
}

export function LandingChat({ en }: { en: boolean }) {
  const language = en ? "en" : "ru";
  const [selected, setSelected] = useState(0);
  const title = en ? "What’s on your mind?" : "С чем можно прийти?";

  return (
    <section className="chat-demo" id="chat-demo" aria-labelledby="chat-heading">
      <h2 id="chat-heading">{title}</h2>
      <div className="demo-topics" id="examples" role="group" aria-label={title}>
        {stories.map((story, i) => {
          const Icon = icons[i];
          return (
            <button type="button" key={story.slug} aria-pressed={selected === i}
              aria-controls="chat-video" onClick={event => {
                setSelected(i);
                const button = event.currentTarget;
                const row = button.parentElement;
                if (row) row.scrollTo({ left: button.offsetLeft - (row.clientWidth - button.offsetWidth) / 2 });
              }}
              onKeyDown={event => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const next = event.key === "ArrowRight" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                if (next instanceof HTMLButtonElement) {
                  next.focus({ preventScroll: true });
                  next.click();
                }
              }}>
              <Icon size={18} aria-hidden />
              {story[language].topic}
            </button>
          );
        })}
      </div>
      <StoryPlayer key={language + selected} en={en} story={stories[selected]} />
    </section>
  );
}

function StoryPlayer({ en, story }: { en: boolean; story: typeof stories[number] }) {
  const language = en ? "en" : "ru";
  const media = "/landing/between-chat-" + (story.slug ? story.slug + "-" : "") + language;
  const { turns: dialogue, duration: videoLength } = story;
  const copy = story[language];
  const steps = [
    { at: 0, label: en ? "Support" : "Поддержка", title: en ? "Tell your story" : "Пишешь, что на душе", text: copy.support },
    { at: story.analysisAt, label: en ? "Explore" : "Разбор", title: copy.method, text: copy.work },
    { at: story.overviewAt, label: en ? "Journal" : "Дневник", title: en ? "Today’s entry" : "Запись за сегодня",
      text: en ? `Between saves the key point in your journal. ${copy.entry}` : `Between сам сохраняет главное в дневнике. ${copy.entry}` },
  ];
  const video = useRef<HTMLVideoElement>(null);
  const playerBox = useRef<HTMLDivElement>(null);
  const manualPause = useRef(false);
  const swipe = useRef<{ x: number; y: number; index: number } | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(videoLength);
  const [failed, setFailed] = useState(false);
  const active = steps.findLastIndex(({ at }) => at <= time);
  const label = playing ? (en ? "Pause" : "Пауза") : (en ? "Play" : "Воспроизвести");

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const visibilityThreshold = 0.72;
    if (reduced.matches) player.dataset.tap = "true";
    function sync() {
      if (!player) return;
      if (!visible || document.hidden) player.pause();
      else if (!manualPause.current && !reduced.matches) start(player);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= visibilityThreshold;
      sync();
    }, { threshold: visibilityThreshold });
    observer.observe(player);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [media]);

  function seek(seconds: number, play = false) {
    const player = video.current;
    if (!player) return;
    player.currentTime = seconds;
    setTime(seconds);
    if (play) {
      setShowControls(false);
      playerBox.current?.closest("section")?.scrollIntoView({ block: "nearest" });
      manualPause.current = false;
      start(player);
    }
  }

  function jump(index: number) {
    if (steps[index]) seek(steps[index].at, true);
  }

  function toggle() {
    const player = video.current;
    if (!player) return;
    setShowControls(!player.paused);
    if (player.paused) {
      manualPause.current = false;
      start(player);
    } else {
      manualPause.current = true;
      player.pause();
    }
  }

  const step = steps[active];
  const progress = (time - step.at) / ((steps[active + 1]?.at ?? duration) - step.at);

  return (
    <>
      <nav className="demo-steps" aria-label={en ? "How Between helps" : "Как помогает Between"}
        onKeyDown={event => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const index = active + (event.key === "ArrowLeft" ? -1 : 1);
            if (steps[index]) {
              event.currentTarget.querySelectorAll("button")[index].focus({ preventScroll: true });
              jump(index);
            }
          }
        }}>
        <div className="demo-message">
          <p>
            <span className="sr-only">{en ? "You" : "Ты"} </span>
            {copy.quote}
            <small aria-hidden="true">02:00 <CheckCheck size={16} /></small>
          </p>
        </div>
        {steps.map(({ at, label, title, text }, i) => (
          <button type="button" key={at} aria-current={active === i ? "step" : undefined}
            aria-controls="chat-video" onClick={() => jump(i)}>
            <span className="step-marker" aria-hidden>{i < active ? <Check size={16} /> : i + 1}</span>
            <strong className="step-title">{title}</strong>
            <span className="step-detail">{text}</span>
            <strong className="step-short">{label}</strong>
            <span className="step-track" aria-hidden><span style={{ transform: "scaleX(" + (i === active ? progress : Number(i < active)) + ")" }} /></span>
          </button>
        ))}
        <div className="step-summary"
          onPointerDown={event => {
            if (!event.isPrimary) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            swipe.current = { x: event.clientX, y: event.clientY, index: active };
          }}
          onPointerCancel={() => { swipe.current = null; }}
          onPointerUp={event => {
            const from = swipe.current;
            if (!from || !event.isPrimary) return;
            swipe.current = null;
            const dx = event.clientX - from.x;
            if (Math.abs(dx) > Math.max(32, Math.abs(event.clientY - from.y))) {
              jump(from.index + (dx < 0 ? 1 : -1));
            }
          }}>
          {steps.map(({ at, title, text }, i) => (
            <p key={at} aria-hidden={i !== active}>
              <strong>{title}</strong>
              {text}
            </p>
          ))}
        </div>
      </nav>
      <div ref={playerBox} className="chat-player" data-controls={showControls}>
        <button type="button" className="chat-movie" aria-label={label} onClick={toggle} disabled={failed}>
          <video ref={video} id="chat-video" muted loop playsInline disablePictureInPicture disableRemotePlayback preload="none" width="720" height="1368"
            src={media + ".mp4?v=6"} poster={media + ".webp?v=4"}
            onLoadedMetadata={event => setDuration(event.currentTarget.duration)}
            onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
            onPlay={event => {
              delete event.currentTarget.dataset.tap;
              setPlaying(true);
            }} onPause={() => setPlaying(false)}
            onError={() => setFailed(true)} />
          {!playing && !failed && time === 0 && <span className="chat-play">
            <Play fill="currentColor" size={26} />
          </span>}
        </button>
        <span className="chat-tap">{en ? "Tap the phone to play" : "Коснись экрана телефона, чтобы начать"}</span>
        {!failed && <div className="chat-controls">
          <button type="button" onClick={toggle} aria-label={label} aria-controls="chat-video">
            {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
          </button>
          <input type="range" min={0} step={0.1} max={duration} value={time}
            aria-label={en ? "Seek" : "Перемотка"} aria-valuetext={clock(time)}
            onChange={event => seek(Number(event.target.value))} />
          <span>{clock(time)} / {clock(duration)}</span>
        </div>}
      </div>
      <ol className={failed ? "chat-transcript" : "sr-only"}>
        {dialogue.map((turn) => <li key={turn.at}>
          <p><b>{en ? "You" : "Ты"}</b> {turn[language][0]}</p>
          <p><b>Between</b> {turn[language][1]}</p>
          {"sticker" in turn && turn.sticker && <p>{en ? "Raccoon with a heart sticker" : "Стикер — енот с сердечком"}</p>}
        </li>)}
        <li><b>{steps[2].title}</b> {steps[2].text}</li>
      </ol>
    </>
  );
}
