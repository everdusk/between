"use client";

import { ArrowDown, BatteryFull, BrainCircuit, ChartNoAxesColumn, CheckCheck, ChevronLeft, EllipsisVertical, MessageCircleHeart, Minus, Plus, Signal, Wifi } from "lucide-react";
import { rates, rubles, weeklyUsd } from "@/lib/landing-rates";
import { Children, isValidElement, type ReactNode, type CSSProperties } from "react";
import { feelingFill } from "@/lib/spectrum";
import { LandingChat, LandingExamples } from "./landing-chat";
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

function ConversationPreview({ en }: { en: boolean }) {
  return (
    <figure className="conversation-preview" aria-label={en ? "Sample chat" : "Пример переписки"}>
      <div className="preview-display">
        <div className="preview-status" aria-hidden="true">
          04:00
          <span><Signal size={15} /><Wifi size={15} /><BatteryFull size={19} /></span>
        </div>
        <div className="preview-contact" aria-hidden="true">
          <ChevronLeft size={22} />
          <span className="preview-avatar" />
          <div><strong>Between</strong><span>{en ? "AI bot" : "ИИ-бот"}</span></div>
          <EllipsisVertical size={18} />
        </div>
        <div className="preview-messages">
          <p>
            <span className="sr-only">{en ? "You" : "Ты"} </span>
            {en ? "Can I talk about him again? Everyone’s tired of hearing it :(" : "Можно я опять про него? Все уже устали слушать(("}
            <small aria-hidden="true">04:00 <CheckCheck size={15} /></small>
          </p>
          <p>
            <span className="sr-only">Between </span>
            {en ? "Of course. Tomorrow too 🫂 What happened?" : "Можно. И завтра тоже можно 🫂 Что случилось?"}
            <small aria-hidden="true">04:00</small>
          </p>
        </div>
      </div>
    </figure>
  );
}

function Benefits({ en }: { en: boolean }) {
  const benefits = [
    {
      Icon: MessageCircleHeart,
      title: en ? "Support 24/7" : "Поддержка 24/7",
      text: en ? "Between listens without judgment and remembers where you left off."
        : "Between выслушает без осуждения и запомнит детали разговора.",
    },
    {
      Icon: BrainCircuit,
      title: en ? "Talk it through with CBT" : "Разбор ситуации по КПТ",
      text: en ? "Separate facts from assumptions and work out what to do next."
        : "Отделишь факты от догадок и решишь, что делать дальше.",
    },
    {
      Icon: ChartNoAxesColumn,
      title: en ? "Tracking your progress" : "Отслеживание прогресса",
      text: en ? "Between keeps your journal for you, tracking your mood and saving key moments from your entries. Over time, even small improvements are easier to spot."
        : "Between сам ведёт дневник, отмечая настроение и важные моменты из твоих записей. Так легче заметить, что со временем меняется к лучшему.",
    },
  ];

  return (
    <ul className="benefits" id="benefits">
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
  );
}

function visibleText(node: ReactNode): string {
  if (isValidElement<{ children?: ReactNode }>(node)) return visibleText(node.props.children);
  if (Array.isArray(node)) return node.map(visibleText).join("");
  return typeof node === "string" ? node : "";
}

// Use the same questions and paragraphs for the visible accordion and its schema.
function Questions({ children }: { children: ReactNode }) {
  const mainEntity = Children.toArray(children).map(detail => {
    if (!isValidElement<{ children: ReactNode }>(detail)) throw new Error("Missing FAQ item");
    const [question, ...paragraphs] = Children.toArray(detail.props.children);
    return { "@type": "Question", name: visibleText(question),
      acceptedAnswer: { "@type": "Answer", text: paragraphs.map(visibleText).join(" ") } };
  });
  const faq = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity };
  return <>
    {children}
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq).replace(/</g, "\\u003c") }} />
  </>;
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
          <nav aria-label={en ? "Page sections" : "Разделы страницы"}>
            <a href="#examples">{en ? "Topics" : "С чем можно прийти"}</a>
            <a href="#chat-demo">{en ? "How it works" : "Как это работает"}</a>
            <a href="#offer">{en ? "Pricing" : "Тарифы"}</a>
            <a href="#faq">FAQ</a>
          </nav>
          <SchemeSwitch />
        </header>
        <section className="chapter-hero">
          <div className="intro">
            <h1>
              {en ? "An AI companion you can talk to." : "ИИ-психолог, которому можно выговориться."}{" "}
              <span className="chapter-accent">{en ? "Even at 4 am." : "Даже в четыре утра."}</span>
            </h1>
            <p>{en ? "For anyone who’s tired of holding it all in but has no one to talk to or doesn’t want to worry loved ones."
              : "Для тех, кто устал держать всё в себе, а поговорить не с кем или не хочется тревожить близких."}</p>
          </div>
          <div className="intro-action">
            <MessengerActions en={en} />
          </div>
          <ConversationPreview en={en} />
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
                <strong>{en ? "What can I do?" : "Что же делать?"}</strong>
                <ArrowDown size={20} aria-hidden />
              </a>
            </div>
          </div>
        </section>

        <section className="how" id="conversation" aria-labelledby="stories">
          <h2 id="stories">
            {en ? "Don’t keep it all inside — " : "Не держи в себе — "}
            <span className="chapter-accent">{en ? "Message Between." : "Напиши Between."}</span>
          </h2>
          <p>{en ? "Between is always within reach. Just write what’s on your mind. You can vent, cry or bring up the same thing for the tenth time."
            : "Between всегда под рукой — просто напиши, что у тебя на душе. Можно пожаловаться, поплакать или в десятый раз рассказать про одно и то же."}</p>
          <ul className="how-highlights">
            <li>
              <MessageCircleHeart aria-hidden />
              <h3>{en ? "Support 24/7" : "Поддержка 24/7"}</h3>
              <p>{en ? "Pick up where you left off. Between remembers the details."
                : "Возвращайся к разговору в любое время. Between помнит детали."}</p>
            </li>
            <li>
              <BrainCircuit aria-hidden />
              <h3>{en ? "CBT tools" : "Разбор по КПТ"}</h3>
              <p>{en ? "Explore where an anxious thought came from and what you can do next."
                : "Разберись, откуда взялась мысль и что с ней делать."}</p>
            </li>
            <li>
              <ChartNoAxesColumn aria-hidden />
              <h3>{en ? "Tracking your progress" : "Отслеживание прогресса"}</h3>
              <p>{en ? "Between keeps your journal automatically so you can notice even small changes for the better."
                : <>Between автоматически ведёт <a className="underline underline-offset-2" href="/blog/avtomaticheskiy-dnevnik-emotsiy/">дневник эмоций</a>, чтобы ты замечала даже небольшие перемены к лучшему.</>}</p>
            </li>
          </ul>
        </section>
        <LandingExamples en={en} />
        <LandingChat key={locale} en={en} />
        <section className="offer" id="offer" aria-labelledby="offer-heading">
          <h2 id="offer-heading">{en ? "What you get with Between" : "Что ты получаешь с Between"}</h2>
          <div className="offer-panel">
            <Benefits en={en} />
            <div className="offer-plans">
              <div className="offer-trial">
                <div>
                  <h3>{en ? "Free trial" : "Попробовать"}</h3>
                  <p>{en ? "First 10 replies from Between" : "Первые 10 ответов от Between"}</p>
                </div>
                <span className="trial-price chapter-accent">0 ₽</span>
              </div>
              <h3 id="plans-heading">{en ? "Subscription" : "Подписка"}</h3>
              <dl className="rates" aria-labelledby="plans-heading">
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
            </div>
          </div>
        </section>
        <section className="offer-action" aria-labelledby="start-heading">
          <h2 id="start-heading">{en ? "Vent now." : "Выговорись сейчас."} <span className="chapter-accent">{en ? "For free." : "Бесплатно."}</span></h2>
          <p className="offer-start">
            {en ? <>Open the bot and tap <strong>“Start”</strong>. Between will ask a few short questions to get to know you. Then you can start chatting.</>
              : <>Открой бота и нажми <strong>«Старт»</strong>. Between задаст несколько коротких вопросов для знакомства, и можно будет сразу начать разговор.</>}
          </p>
          <MessengerActions en={en} />
          <QrCard svg={qrSvg} en={en} />
        </section>
        <section className="questions" id="faq">
          <h2>FAQ<span className="sr-only">{en ? " about Between" : " о Between"}</span></h2>
          <Questions>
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
                : "ChatGPT — универсальный помощник. Between совмещает разговор, техники КПТ и дневник. Ты пишешь как есть. Не нужно каждый раз объяснять боту, какие вопросы тебе задать, или переносить переписку в отдельный трекер настроения."}</p>
              <p>{en ? "For example, say you mention feeling anxious before a call with your manager several times. Your weekly overview brings those moments together so you can spot the pattern and decide what to talk about next."
                : "Например, за неделю ты несколько раз пишешь, что тревожишься перед созвоном с руководителем. В обзоре недели Between соберёт эти записи вместе. Так легче заметить, что повторяется, и решить, о чём хочется поговорить подробнее."}</p>
            </details>
            <details>
              <Question>{en ? "Can Between replace a therapist?" : "Может ли Between заменить психолога?"}</Question>
              <p>{en ? "No. Between is an AI bot. It can misunderstand you or get things wrong. It can’t diagnose you or provide therapy."
                : "Нет. Between — ИИ-бот. Он может неправильно тебя понять или ошибиться. Он не ставит диагнозов и не проводит психотерапию."}</p>
              <p>{en ? "If you’re in immediate danger, contact local emergency services right away. Don’t wait for the bot to reply."
                : "Если тебе прямо сейчас угрожает опасность, обратись в местную экстренную службу. Не жди ответа бота."}</p>
            </details>
            <details>
              <Question>{en ? "What if I already see a therapist?" : "А если у меня уже есть психолог?"}</Question>
              <p>{en ? "Between is available between sessions. Tell it what happened while it’s still fresh. It keeps the important details in your journal and tracks how your mood changes."
                : "Между встречами можно рассказать Between о том, что случилось, пока ты помнишь детали. Бот сохранит важное в дневнике и отметит, как менялось настроение."}</p>
              <p>{en ? "Before your next session, open the weekly overview to see recurring topics and choose what you’d like to discuss."
                : "Перед сеансом открой обзор недели. Там видно, какие темы повторялись. Выбери то, что хочется обсудить с психологом."}</p>
            </details>
            <details>
              <Question>{en ? "What if it’s not for me?" : "А если мне не понравится?"}</Question>
              <p>{en ? "You can stop the bot. If you’d like to tell us why, email us at"
                : "Можно просто остановить бота. Будем признательны, если напишешь нам, что не подошло, на почту"}{" "}
                <a href={`mailto:${feedbackEmail}`}>{feedbackEmail}</a>.</p>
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
          </Questions>
        </section>
        <footer>
          <BrandLogo />
          <nav aria-label={en ? "Links" : "Дополнительно"}>
            <a href="/about/">{en ? "About" : "О Between"}</a>
            <a href="/blog/">{en ? "Blog" : "Блог"}</a>
            <a href={`mailto:${feedbackEmail}`}>{feedbackEmail}</a>
            <a href="/privacy/">{en ? "Privacy policy" : "Политика конфиденциальности"}</a>
            <a href="/terms/">{en ? "Terms of use" : "Условия использования"}</a>
            <a href="/personal-data/">{en ? "Personal data processing" : "Обработка персональных данных"}</a>
          </nav>
        </footer>
      </div>
    </main>
  );
}
