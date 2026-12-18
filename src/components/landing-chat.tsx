"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { turns as dialogue, duration as videoLength, overviewAt } from "./landing-conversation.json";
import "./landing-chat.css";

const chapters = [
  {
    at: dialogue[0].at,
    ru: ["Выговориться", "Пиши в любое время дня и ночи."],
    en: ["Let it out", "Write any time of day or night."],
  },
  {
    at: dialogue[2].at,
    ru: ["Быть услышанным", "Between действительно тебя понимает, а также подстраивается под твой стиль общения."],
    en: ["Feel heard", "Between understands you and adapts to the way you talk."],
  },
  {
    at: dialogue[5].at,
    ru: ["Разобраться в чувствах", "Работаем с противоречивыми чувствами без осуждения."],
    en: ["Sort through your feelings", "Work through conflicting emotions without judgment."],
  },
  {
    at: dialogue[7].at,
    ru: ["Посмотреть на ситуацию иначе", "Between помогает найти новое понимание твоей ситуации."],
    en: ["See things differently", "Between helps you look at your situation from a different angle."],
  },
  {
    at: dialogue[9].at,
    ru: ["Получить поддержку", "Память о деталях и эмоциональная поддержка."],
    en: ["Get support", "Between remembers the details and offers emotional support."],
  },
  {
    at: overviewAt,
    ru: ["Отслеживать настроение", "Between сам отслеживает настроение по твоим записям и сохраняет всё важное в приложении."],
    en: ["Track your mood", "Between automatically tracks your mood from your entries and saves what matters in the app."],
  },
];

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
  const media = "/landing/between-chat-" + language;
  const video = useRef<HTMLVideoElement>(null);
  const playerBox = useRef<HTMLDivElement>(null);
  const manualPause = useRef(false);
  const swipe = useRef<{ x: number; y: number; index: number } | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(videoLength);
  const [failed, setFailed] = useState(false);
  const active = chapters.findLastIndex(({ at }) => at <= time);
  const label = playing ? (en ? "Pause" : "Пауза") : (en ? "Play" : "Воспроизвести");

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const visibilityThreshold = 0.85;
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
      playerBox.current?.scrollIntoView({ block: "nearest" });
      manualPause.current = false;
      start(player);
    }
  }

  function jump(index: number) {
    if (chapters[index]) seek(chapters[index].at, true);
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

  return (
    <section className="chat-demo" id="chat-demo" aria-labelledby="chat-heading">
      <h2 id="chat-heading">{en ? "How does it work?" : "Как это работает?"}</h2>
      <nav className="chat-chapters" aria-label={en ? "Demo chapters" : "Главы демо"}>
        {chapters.map((chapter, i) => (
          <button type="button" key={chapter.at} aria-current={active === i ? "step" : undefined}
            aria-controls="chat-video" onClick={() => seek(chapter.at, true)}>
            <span className="chat-number" aria-hidden>{i + 1}</span>
            <span className="chat-title">{chapter[language][0]}</span>
            <span className="chat-caption">{chapter[language][1]}</span>
          </button>
        ))}
      </nav>
      <nav className="chat-slider" aria-label={en ? "Demo chapters" : "Главы демо"}
        onKeyDown={event => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            jump(active + (event.key === "ArrowLeft" ? -1 : 1));
          }
        }}>
        <div className="chat-slide-nav">
          {chapters.map((chapter, i) => (
            <button key={chapter.at} type="button" aria-label={`${i + 1}. ${chapter[language][0]}`}
              aria-current={i === active ? "step" : undefined} aria-controls="chat-video" onClick={() => jump(i)}>
              <span className="chat-number" aria-hidden>{i + 1}</span>
            </button>
          ))}
        </div>
        <div className="chat-slide-window"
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
          <div className="chat-slides" style={{ transform: "translateX(" + (-100 * active) + "%)" }}>
            {chapters.map((chapter, i) => <div key={chapter.at} aria-hidden={i !== active}>
              <strong>{chapter[language][0]}</strong>
              <span>{chapter[language][1]}</span>
            </div>)}
          </div>
        </div>
      </nav>
      <div ref={playerBox} className="chat-player" data-controls={showControls}>
        <button type="button" className="chat-movie" aria-label={label} onClick={toggle} disabled={failed}>
          <video ref={video} id="chat-video" muted loop playsInline disablePictureInPicture disableRemotePlayback preload="none" width="720" height="1368"
            src={media + ".mp4?v=5"} poster={media + ".webp?v=3"}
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
          {turn.sticker && <p>{en ? "Raccoon with a heart sticker" : "Стикер — енот с сердечком"}</p>}
        </li>)}
        <li><b>{chapters.at(-1)?.[language][0]}</b> {chapters.at(-1)?.[language][1]}</li>
      </ol>
    </section>
  );
}
