"use client";

import { Timer, Check, CheckCheck, HeartCrack, MessagesSquare, Pause, Play, Speech, Waves } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import breakup from "./landing-conversation.json";
import "./landing-chat.css";

const examples = [
  {
    Icon: Waves,
    ru: ["Тревога", "До важного разговора ещё два дня, а в голове ты уже провела его раз сто."],
    en: ["Anxiety", "That difficult conversation is still two days away. You’ve already had it a hundred times in your head."],
  },
  {
    Icon: Speech,
    ru: ["Самокритика", "Выступление прошло отлично, а ты ненавидишь себя за то, что запнулась на одном слове."],
    en: ["Self-criticism", "Your talk went great, but you hate yourself for stumbling over one word."],
  },
  {
    Icon: MessagesSquare,
    ru: ["Отношения", "Смотришь, как он делает ремонт для Лусии в GTA VI, и злишься. Ты уже третий день просишь его убрать носки с пола."],
    en: ["Relationships", "It drives you mad watching him fix up the house for Lucia in GTA VI. You’ve been asking him to pick his socks up off the floor for three days."],
  },
  {
    Icon: Timer,
    ru: ["Прокрастинация", "К обеду ты успела переделать кучу дел. Кроме того самого, ради которого открыла ноутбук."],
    en: ["Procrastination", "By lunch you’ve done a dozen things. Just not the one you opened your laptop to do."],
  },
  {
    Icon: HeartCrack,
    ru: ["Расставание", "Все вокруг уже решили, что тебе пора двигаться дальше. А тебе всё ещё больно."],
    en: ["Breakup", "Everyone around you has decided it’s time for you to move on. But it still hurts."],
  },
];

export function LandingExamples({ en }: { en: boolean }) {
  return (
    <section className="conversation-examples" id="examples" aria-labelledby="examples-heading">
      <h2 id="examples-heading">{en ? "What’s on your mind?" : "С чем можно прийти?"}</h2>
      <ul>
        {examples.map(example => {
          const { Icon } = example;
          const [topic, description] = en ? example.en : example.ru;
          return (
            <li key={topic}>
              <Icon size={21} aria-hidden />
              <strong>{topic}</strong>
              <p>{description}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function clock(value: number) {
  return Math.floor(value / 60) + ":" + String(Math.floor(value % 60)).padStart(2, "0");
}

function start(video: HTMLVideoElement) {
  void video.play().catch(error => {
    if (error.name === "NotAllowedError") video.dataset.tap = "true";
  });
}

export function LandingChat({ en }: { en: boolean }) {
  return (
    <section className="chat-demo" id="chat-demo" aria-labelledby="chat-heading">
      <h2 id="chat-heading">{en ? "How does it work?" : "Как это работает?"}</h2>
      <StoryPlayer en={en} />
    </section>
  );
}

function StoryPlayer({ en }: { en: boolean }) {
  const language = en ? "en" : "ru";
  const media = "/landing/between-chat-" + language;
  const { turns: dialogue, duration: videoLength, overviewAt } = breakup;
  const steps = [
    {
      at: 0, label: en ? "Support" : "Поддержка",
      title: en ? "Tell your story" : "Пишешь, что на душе",
      text: en ? "You want to call your ex. Between asks what happened today and listens to why you want to tell him first."
        : "Хочется позвонить бывшему. Between спрашивает, что случилось сегодня. Оказывается, тебя повысили, а он знает, чего тебе это стоило.",
    },
    {
      at: dialogue[5].at, label: en ? "Explore" : "Разбор",
      title: en ? "Examine a thought" : "Проверяете мысль",
      text: en ? "“If I miss him, was leaving a mistake?” Between asks you to imagine waking up together again. How does that feel?"
        : "«Если скучаю, значит, зря ушла?» Between предлагает представить, что вы снова живёте вместе. Что ты чувствуешь?",
    },
    {
      at: overviewAt, label: en ? "Journal" : "Дневник",
      title: en ? "Today’s entry" : "Запись за сегодня",
      text: en ? "Between saves what stood out in your journal. You miss his jokes, but not the nights you spent waiting to hear his keys in the lock."
        : "Between сам сохраняет главное в дневнике. Ты скучаешь по его шуткам, но не по ночам, когда ждала звука ключей в замке.",
    },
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
            {en ? "I got promoted. The first person I wanted to tell was my ex."
              : "Меня повысили. И первым делом я захотела рассказать об этом бывшему мужу."}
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
