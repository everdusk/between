"use client";

import { ArrowDown, BrainCircuit, ChartNoAxesColumn, Clock3, MessageCircleHeart, Minus, Plus, ThumbsDown, ThumbsUp, Wallet } from "lucide-react";
import type { CSSProperties } from "react";
import { feelingFill } from "@/lib/spectrum";
import { LandingChat } from "./landing-chat";
import { MessengerActions, QrCard } from "./landing-messengers";
import { BrandLogo } from "./brand-logo";
import { SchemeSwitch } from "./scheme-switch";
import { useI18n } from "./locale-provider";
import "./landing-chapters.css";

// Switch to feelbetween.app when the new support mailbox is ready.
const feedbackEmail = "help@between-journal.ru";

const landingSpectrum = {
  "--spectrum-blue": feelingFill("грусть"),
  "--spectrum-pink": feelingFill("стыд"),
  "--spectrum-violet": feelingFill("напряжение"),
  "--spectrum-teal": feelingFill("спокойно"),
  "--spectrum-orange": feelingFill("тревожно"),
  "--spectrum-gold": feelingFill("радость"),
} as CSSProperties;

// Bank of Russia, 18.12.2026. Fixed for this landing preview, independent of checkout.
const usdToRub = 83.2852;
const weeklyUsd = 5;
const monthlyUsd = 15;
const rubles = (usd: number) => Math.round(usd * usdToRub).toLocaleString("ru-RU") + " ₽";

const rates = [
  { ru: "Неделя", en: "Week", usd: weeklyUsd, days: 7 },
  { ru: "Месяц", en: "Month", usd: monthlyUsd, days: 30 },
  { ru: "Год", en: "Year", usd: 70, days: 365 },
].map(({ ru, en, usd, days }) => {
  const perWeek = usd * 7 / days;
  return {
    ru, en,
    total: rubles(usd),
    weekly: rubles(perWeek),
    discount: Math.round(100 * (1 - perWeek / weeklyUsd)),
  };
});

function Benefits({ en }: { en: boolean }) {
  const benefits = [
    {
      Icon: Clock3,
      title: en ? "A chance to vent" : "Возможность выговориться",
      text: en ? "Write any time, day or night, even when everyone else is asleep."
        : "Пиши в любое время дня и ночи, даже когда все уже спят.",
    },
    {
      Icon: MessageCircleHeart,
      title: en ? "Support without judgment" : "Поддержку без осуждения",
      text: en ? "Between will listen, even if it’s the tenth time you’ve brought up the same thing."
        : "Between выслушает, даже если ты в десятый раз говоришь об одном и том же.",
    },
    {
      Icon: BrainCircuit,
      title: en ? "Help through difficult times" : "Помощь в трудные периоды",
      text: en ? "Between uses CBT techniques to help you notice which thoughts make you feel worse."
        : "С помощью техник КПТ ты сможешь заметить, какие мысли усиливают переживания.",
    },
    {
      Icon: Wallet,
      title: en ? "More for your money" : "Нереальную выгоду",
      text: <><strong>{rubles(monthlyUsd)}</strong>{en
        ? " for a month of Between compared with 4 000–5 000 ₽ for one therapy session."
        : " за месяц с Between против 4 000–5 000 ₽ за один сеанс у психолога."}</>,
    },
    {
      Icon: ChartNoAxesColumn,
      title: en ? "Mood tracking and topics to discuss" : "Трекинг эмоций и важных тем",
      text: en ? "Your weekly overview shows how your mood changed and helps you choose what to discuss with your therapist."
        : "В обзоре недели ты увидишь, как менялось настроение, и сможешь выбрать, что обсудить с психологом.",
    },
  ];

  return (
    <section className="benefits" id="benefits" aria-labelledby="benefits-heading">
      <h2 id="benefits-heading">{en ? "What you get" : "Итого, ты получаешь:"}</h2>
      <ul>
        {benefits.map(({ Icon, title, text }) => (
          <li key={title}>
            <Icon aria-hidden />
            <div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Question({ children }: { children: string }) {
  return (
    <summary>
      {children}
      <Plus aria-hidden />
      <Minus aria-hidden />
    </summary>
  );
}

export function LandingPage({ qrSvg }: { qrSvg: string }) {
  const { locale } = useI18n();
  const en = locale === "en";
  return (
    <main className="between-landing chapter-page" style={landingSpectrum} lang={en ? "en" : "ru"}>
      <div className="chapter-wrap">
        <header>
          <b><BrandLogo /></b>
          <SchemeSwitch />
        </header>
        <section className="chapter-hero">
          <div className="intro">
            <h1>
              {en ? "Talk things through with an AI bot." : (
                <>Выговорись и получи поддержку <span>от ИИ-бота.</span></>
              )}{" "}
              <span className="chapter-accent">{en ? "Even at 4 am." : "Даже в четыре утра."}</span>
            </h1>
            <p>{en ? "For anyone who’s tired of keeping it all inside but has no one to talk to or doesn’t want to worry their loved ones."
              : "Для тех, кто устал держать всё в\u00a0себе, а\u00a0поговорить не\u00a0с\u00a0кем или\u00a0не\u00a0хочется тревожить близких."}</p>
          </div>
          <div className="intro-action">
            <MessengerActions en={en} />
          </div>
          <div className="situations-group">
            <div className="raccoon-message">
              <span>
                <strong>{en ? "I’m here 24/7." : "Я на связи 24/7."}</strong>{" "}
                {en ? "100% understanding, 0% judgment" : "100% понимания, 0% осуждения"}
              </span>
            </div>
            <div className="situations">
              <ul>
                <li>{en ? "Do you lie awake going over what you might have done wrong?" : "Ложишься спать и снова думаешь, где ты ошиблась?"}</li>
                <li>{en ? "Do you worry your friend will say “Him again?”" : "Боишься услышать от подруги «Опять ты про него?»"}</li>
                <li>{en ? "Is there something you’re too embarrassed to tell even the people closest to you?" : "Стыдно рассказать о случившемся даже близким?"}</li>
                <li>{en ? "Is therapy three days away when you need to talk tonight?" : "До психолога ещё три дня, а поговорить нужно сегодня?"}</li>
              </ul>
              <a href="#stories">
                <strong>{en ? "Sound familiar? Keep scrolling" : "Знакомо? Листай дальше"}</strong>
                <ArrowDown size={20} aria-hidden />
              </a>
            </div>
            <div className="support-stories" id="stories">
              <section>
                <p><strong>{en ? "72% of respondents feel uncomfortable"
                  : "72% людей испытывают дискомфорт"}</strong>{en
                  ? " talking about their true feelings because:"
                  : ", когда рассказывают о своих настоящих чувствах, потому что:"}</p>
                <ul>
                  <li>{en ? "they’re afraid of burdening others with their problems." : "боятся обременять других своими проблемами."}</li>
                  <li>{en ? "they’re afraid of being judged." : "боятся осуждения."}</li>
                </ul>
              </section>
              <section>
                <h2>{en ? "Why don’t people see a psychologist?" : "Почему не обращаются к психологу?"}</h2>
                <ul>
                  <li>{en ? "they can’t afford it." : "не имеют финансовой возможности."}</li>
                  <li>{en ? "they don’t want to discuss their private life with a stranger." : "не хотят обсуждать личную жизнь с незнакомым человеком."}</li>
                  <li>{en ? "they don’t have enough time." : "не хватает времени."}</li>
                </ul>
                <p>
                  {en ? "Even if you see a therapist once a week," : "Даже если и есть психолог, то сессия раз в неделю,"}{" "}
                  <strong>{en ? "you can have a hard time every day." : "а плохо может быть каждый день."}</strong>
                </p>
              </section>
            </div>
          </div>
        </section>

        <section className="how" id="conversation">
          <div className="how-intro">
            <h2>{en ? "So what can you do?" : "Что же делать?"}</h2>
            <p>
              {en ? "You don’t have to get through the hard parts of life on your own. "
                : "Хватит пытаться самостоятельно пережить трудные этапы в жизни. "}
              <strong>{en ? "Message the Between bot." : "Напиши боту Between."}</strong>
            </p>
          </div>
          <div className="how-steps">
            <article>
              <h3>{en ? "What you get" : "Что ты получишь"}</h3>
              <ul>
                <li>{en ? "Someone to talk to 24/7 who will listen and support you without judgment."
                  : "Собеседника, который доступен 24/7, никогда не осудит и всегда поддержит."}</li>
                <li>{en ? "A companion who can help you work through difficult feelings using cognitive behavioral therapy (CBT) techniques."
                  : "Компаньона, который поможет разобраться в сложных чувствах с помощью техник когнитивно-поведенческой терапии (КПТ)."}</li>
                <li>
                  {en ? "A month of round-the-clock access to Between costs " : "Прямую денежную выгоду. Один сеанс у психолога может стоить 4 000–5 000 ₽. Between стоит "}
                  <strong>{rubles(monthlyUsd)}</strong>
                  {en ? "." : " в месяц с доступом в любое время дня и ночи."}
                </li>
              </ul>
            </article>
            <article>
              <h3>{en ? "What if I already see a therapist?" : "А если у меня уже есть психолог?"}</h3>
              <ul>
                <li>{en ? "If you see your therapist once a week, you can talk to Between 24/7 between sessions."
                  : "Даже если встреча с психологом раз в неделю, Between доступен 24/7. Можно выговориться, не дожидаясь следующей сессии."}</li>
                <li>{en ? "Between helps you track your mood and groups your notes by topic. Before your next session, you can look back over the week and decide what to bring up."
                  : "Between помогает отслеживать настроение и объединяет твои записи по темам. Перед сессией ты сможешь вспомнить, что происходило за неделю, и выбрать, что обсудить с психологом."}</li>
              </ul>
            </article>
          </div>
        </section>
        <LandingChat en={en} />
        <Benefits en={en} />
        <section className="offer" id="offer">
          <h2>{en ? "Vent now." : "Выговорись сейчас."} <span className="chapter-accent">{en ? "For free." : "Бесплатно."}</span></h2>
          <p className="offer-start">
            <span>{en ? <>Open the bot and tap <strong>“Start”</strong> to get acquainted.</>
              : <>Переходи в бота и нажимай кнопку <strong>«Старт»</strong>, чтобы начать знакомство.</>}</span>
            <span>{en ? "Between will ask a few quick questions to get to know you better. Then you can start chatting right away."
              : "Between задаст несколько коротких вопросов, чтобы понимать тебя лучше, после чего можно будет сразу начать общение."}</span>
          </p>
          <MessengerActions en={en} />
          <QrCard svg={qrSvg} en={en} />
          <h3>{en ? "Like it?" : "Понравилось?"}<ThumbsUp aria-hidden /></h3>
          <p>{en ? "Great! Choose a plan that works for you to keep chatting."
            : "Супер! Чтобы продолжить разговор, выбери удобный тариф."}</p>
          <dl className="rates">
            {rates.map((rate) => (
              <div key={rate.en}>
                <dt>
                  {en ? rate.en : rate.ru}
                  {rate.discount > 0 && <span className="rate-off">−{rate.discount}%</span>}
                </dt>
                <dd>
                  <span className="rate-total">{rate.total}</span>
                  <span className="rate-weekly">
                    {rate.discount > 0 && <s>{rubles(weeklyUsd)}</s>}
                    {rate.weekly}{en ? "/wk" : "/нед."}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
          <h3>{en ? "Not for you?" : "Не понравилось?"}<ThumbsDown aria-hidden /></h3>
          <p>{en ? "No commitment. Just stop the bot." : "Никаких обязательств — просто останови бота."}</p>
          <p className="offer-feedback">
            {en ? "We’d appreciate hearing why. Email us at" : "Будем признательны, если напишешь почему на почту"}{" "}
            <a href={`mailto:${feedbackEmail}`}>{feedbackEmail}</a>
          </p>
        </section>
        <section className="questions" id="faq">
          <h2>FAQ</h2>
          <details>
            <Question>{en ? "Is it safe to share personal things with Between?" : "Безопасно ли рассказывать Between о личном?"}</Question>
            <p>{en ? "Between saves important moments from your conversations in your journal. Your journal entries and the bot’s memory are encrypted on Between’s servers."
              : "Between сохраняет важные моменты из разговоров в твоём дневнике. На серверах Between записи дневника и память бота хранятся в зашифрованном виде."}</p>
            <p>{en ? "To reply, Between sends your message and relevant parts of your chat and journal to an external AI model. You can leave out names, addresses and other identifying details."
              : "Чтобы ответить, Between передаёт внешней ИИ-модели твоё сообщение и подходящие фрагменты переписки и дневника. Фамилии, адреса и другие детали, по которым можно узнать тебя или близких, лучше опустить."}</p>
          </details>
          <details>
            <Question>{en ? "How is Between different from ChatGPT?" : "Чем Between отличается от ChatGPT?"}</Question>
            <p>{en ? "ChatGPT is a general-purpose assistant. Between is built for emotional support. As you talk, it saves important moments in your journal and tracks your mood from your entries."
              : "ChatGPT — универсальный помощник. Between создан для эмоциональной поддержки. Пока ты рассказываешь, что случилось, он сохраняет важное в дневнике и сам отслеживает настроение по твоим записям."}</p>
            <p>{en ? "For example, say you mention feeling anxious before a call with your manager several times. Your weekly overview brings those moments together so you can spot the pattern and decide what to talk about next."
              : "Например, за неделю ты несколько раз пишешь, что тревожишься перед созвоном с руководителем. В обзоре недели Between соберёт эти записи вместе. Так легче заметить, что повторяется, и решить, о чём хочется поговорить подробнее."}</p>
          </details>
          <details>
            <Question>{en ? "Can Between replace a therapist?" : "Может ли Between заменить психолога?"}</Question>
            <p>{en ? "No. Between is an AI bot. It can misunderstand you or get things wrong. It can’t diagnose you or provide therapy."
              : "Нет. Between — ИИ-бот. Он может неправильно тебя понять или ошибиться. Он не ставит диагнозов и не проводит психотерапию."}</p>
            <p>{en ? "If your next session is days away and you need to talk now, you can tell Between what happened. It can help you put your feelings into words and decide what to bring up with your therapist."
              : "Если до встречи с психологом ещё несколько дней, а выговориться нужно сейчас, расскажи Between, что случилось. Он поможет подобрать слова для того, что ты чувствуешь, и решить, что обсудить на встрече."}</p>
            <p>{en ? "If you’re in immediate danger, contact local emergency services right away. Don’t wait for the bot to reply."
              : "Если тебе прямо сейчас угрожает опасность, обратись в местную экстренную службу. Не жди ответа бота."}</p>
          </details>
          <details>
            <Question>{en ? "How do I delete my chat?" : "Как удалить переписку?"}</Question>
            <p>
              <strong>{en ? "To delete everything from Between’s servers," : "Чтобы удалить всю переписку и дневник с серверов Between,"}</strong>{" "}
              {en ? "open the Between app, go to Account, choose “Delete my data” and confirm. This also permanently deletes your Between account and the bot’s memory. The chat stays in your messaging app. To remove it there too, open the chat menu and choose the option to clear the history or delete the chat."
                : "открой приложение Between, перейди в «Аккаунт», нажми «Удалить мои данные» и подтверди удаление. Аккаунт Between и память бота тоже удалятся. Восстановить данные не получится. В мессенджере переписка останется. Чтобы убрать её и там, открой меню чата с Between и выбери очистку истории или удаление чата."}
            </p>
            <p>
              <strong>{en ? "To have Between forget one message," : "Чтобы Between забыл одно сообщение,"}</strong>{" "}
              {en ? "tap Reply on your message or the bot’s reply in Telegram and send just the word «забудь». Between will confirm once it forgets that exchange."
                : "в Telegram нажми «Ответить» на своё сообщение или ответ бота и отправь одно слово «забудь». Between подтвердит, что убрал из памяти твоё сообщение и свой ответ."}
            </p>
            <p>
              <strong>{en ? "If you just delete a message in your messaging app," : "Если просто удалить сообщение в мессенджере,"}</strong>{" "}
              {en ? "it disappears from the chat. This can help keep someone from reading it on your screen by accident. The saved message stays in Between’s history."
                : "оно исчезнет из чата. Это удобно, если ты не хочешь, чтобы кто-то случайно прочитал его на твоём экране. При этом сообщение останется в истории Between."}
            </p>
          </details>
        </section>
        <footer>
          <BrandLogo />
          <nav aria-label={en ? "Links" : "Дополнительно"}>
            <a href="/privacy">{en ? "Privacy policy" : "Политика конфиденциальности"}</a>
            <a href="/terms">{en ? "Terms of use" : "Условия использования"}</a>
            <a href="/personal-data">{en ? "Personal data processing" : "Обработка персональных данных"}</a>
          </nav>
        </footer>
      </div>
    </main>
  );
}
