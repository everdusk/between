import { ArrowRight, ArrowUpRight, HeartCrack, MessageCircle, Timer, Speech } from "lucide-react";
import { GuideFrame } from "@/components/journal-guide";
import { blogIndex, guideIndex, guideMetadata, guides, journalGuides, posts } from "@/lib/guides";
import { LANDING_ORIGIN } from "@/lib/landing-seo";
import "./blog.css";

export const metadata = guideMetadata("blog");

const topics = {
  breakup: [HeartCrack, "Расставание"],
  ex: [MessageCircle, "Отношения"],
  shame: [Speech, "Самокритика"],
  delay: [Timer, "Прокрастинация"],
} as const;

const collection = {
  "@context": "https://schema.org",
  "@type": "CollectionPage",
  name: blogIndex.title, description: blogIndex.description, url: LANDING_ORIGIN + blogIndex.path,
  inLanguage: "ru",
  mainEntity: {
    "@type": "ItemList",
    itemListElement: Object.values(guides).map(({ path, title }, i) => ({
      "@type": "ListItem", position: i + 1, name: title, url: LANDING_ORIGIN + path,
    })),
  },
};

export default function BlogPage() {
  const { talk, automatic, ...articles } = posts;
  return <GuideFrame>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(collection).replace(/</g, "\\u003c") }} />
    <header className="guide-title blog-heading">
      <h1>Блог Between</h1>
      <p>О том, что бывает трудно сказать вслух</p>
    </header>
    <a className="blog-lead glass" href={talk.path}>
      <div>
        <h2>{talk.title}</h2>
        <p>{talk.description}</p>
        <span>Читать статью <ArrowRight size={19} aria-hidden /></span>
      </div>
      <div className="blog-messages" aria-hidden>
        <span>Слушай, у тебя есть минут десять? Мне бы просто выговориться</span>
        <span>Да, я здесь. Что случилось?</span>
      </div>
    </a>
    <ul className="blog-grid">
      {Object.entries(articles).map(([id, article]) => {
        const [Icon, category] = topics[id as keyof typeof articles];
        return <li key={article.path}>
          <a className="glass" href={article.path}>
            <span><Icon size={20} aria-hidden />{category}<ArrowUpRight size={18} aria-hidden /></span>
            <h2>{article.title}</h2>
            <p>{article.description}</p>
          </a>
        </li>;
      })}
    </ul>
    <section className="blog-guides">
      <h2><a href={guideIndex.path}>Дневник эмоций <ArrowUpRight size={22} aria-hidden /></a></h2>
      <ul>{[automatic, ...Object.values(journalGuides)].map(guide =>
        <li key={guide.path}><a href={guide.path}>{guide.title}<ArrowRight size={19} aria-hidden /></a></li>)}</ul>
    </section>
  </GuideFrame>;
}
