/* eslint-disable @next/next/no-html-link-for-pages -- The homepage selects the public landing or saved diary in its document boot script. */
import type { ReactNode } from "react";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { blogIndex, guides, guideUpdated, posts, journalGuides, guideSchema, type GuideTopic } from "@/lib/guides";
import { BrandLogo } from "./brand-logo";
import { SchemeSwitch } from "./scheme-switch";
import { GuideStart } from "./guide-start";
import "./journal-guide.css";

export function GuideFrame({ children }: { children: ReactNode }) {
  return <div className="journal-guide">
    <header className="guide-masthead">
      <a href="/" aria-label="Between — на главную"><BrandLogo /></a>
      <SchemeSwitch />
    </header>
    <main className="guide-main">{children}</main>
  </div>;
}

const related: Record<GuideTopic, GuideTopic[]> = {
  talk: ["worry", "anger", "therapy"],
  breakup: ["ex", "talk", "emotions"],
  ex: ["breakup", "talk", "worry"],
  shame: ["worry", "eq", "anger"],
  delay: ["shame", "worry", "emotions"],
  worry: ["shame", "delay", "talk"],
  eq: ["anger", "emotions", "shame"],
  automatic: ["emotions", "anger", "therapy"],
  emotions: ["automatic", "worry", "therapy"],
  anger: ["talk", "eq", "shame"],
  therapy: ["talk", "emotions", "ex"],
};

export function GuideCards({ except }: { except?: GuideTopic }) {
  const cards = except ? related[except].map(key => guides[key]) : [posts.automatic, ...Object.values(journalGuides)];
  return <ul className="guide-cards">{cards.map(guide =>
    <li key={guide.path}><a className="glass" href={guide.path}>
      <span>{guide.shortTitle}<ArrowUpRight size={18} aria-hidden /></span>
      <p>{guide.description}</p>
    </a></li>
  )}</ul>;
}

export function JournalGuide({ topic, children }: { topic: GuideTopic; children: ReactNode }) {
  const guide = guides[topic];
  return <GuideFrame>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(guideSchema(topic)).replace(/</g, "\\u003c") }} />
    <article>
      <header className="guide-title">
        <nav className="guide-crumbs" aria-label="Навигационная цепочка">
          <a href="/">Главная</a><ChevronRight aria-hidden size={14} /><a href={blogIndex.path}>Блог</a>
          <ChevronRight aria-hidden size={14} /><span aria-current="page">{guide.shortTitle}</span>
        </nav>
        <h1>{guide.title}</h1>
        <p className="guide-byline"><a href="/about/">Редакция Between</a> · Обновлено{" "}
          <time dateTime={guideUpdated(topic)}>{new Date(guideUpdated(topic)).toLocaleDateString("ru-RU", {
            day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
          })}</time>
        </p>
      </header>
      <div className="guide-prose glass-strong">{children}<GuideStart placement={`guide_${topic}`} /></div>
    </article>
    <nav className="guide-related" aria-label="Читайте также"><h2>Читайте также</h2><GuideCards except={topic} /></nav>
  </GuideFrame>;
}

type Questions = readonly (readonly [string, string])[];

export function BlogPost({ topic, children, questions, source }: {
  topic: keyof typeof import("@/lib/guides").posts;
  children: ReactNode;
  questions: Questions;
  source: readonly [string, string];
}) {
  const faq = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map(([name, text]) => ({
      "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text },
    })),
  };
  return <JournalGuide topic={topic}>
    {children}
    <h2>Частые вопросы</h2>
    <div className="guide-faq">
      {questions.map(([question, answer]) => <details key={question}>
        <summary>{question}</summary><p>{answer}</p>
      </details>)}
    </div>
    <p className="guide-source">По теме · <a href={source[0]}>{source[1]}</a></p>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq).replace(/</g, "\\u003c") }} />
  </JournalGuide>;
}
