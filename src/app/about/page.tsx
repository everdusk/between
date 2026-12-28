/* eslint-disable @next/next/no-html-link-for-pages -- Standalone public site. */
import { GuideFrame } from "@/components/journal-guide";
import { LEGAL_EMAIL, LEGAL_INN, LEGAL_NAME } from "@/lib/legal";
import { LANDING_ORIGIN, LANDING_OG_IMAGE } from "@/lib/landing-seo";

const title = "О Between и редакции блога";
const description = "Кто делает Between, как работает ИИ-бот с автоматическим дневником эмоций, о чём пишет редакция блога и куда сообщить об ошибке или задать вопрос.";
export const metadata = {
  title: { absolute: title }, description, alternates: { canonical: "/about/" },
  openGraph: { title, description, url: LANDING_ORIGIN + "/about/", images: [LANDING_OG_IMAGE], locale: "ru_RU" },
  twitter: { card: "summary_large_image", title, description, images: [LANDING_OG_IMAGE] },
};

export default function AboutPage() {
  return <GuideFrame>
    <header className="guide-title"><h1>О Between</h1></header>
    <div className="guide-prose glass-strong">
      <p><a href="/">Between</a> — ИИ-бот для эмоциональной поддержки в Telegram и MAX. С ним можно выговориться, разобраться в переживаниях и вернуться к важным моментам в <a href="/blog/avtomaticheskiy-dnevnik-emotsiy/">автоматическом дневнике эмоций</a>.</p>
      <p>Ответы создаёт ИИ. Он может ошибаться. Between не ставит диагнозы и не заменяет психолога, врача или экстренную помощь.</p>
      <h2>Редакция Between</h2>
      <p>В <a href="/blog/">блоге</a> мы разбираем повседневные ситуации и показываем, как начать разговор или сделать запись в дневнике. Примеры переписок и записей придуманы для иллюстрации.</p>
      <h2>Как с нами связаться</h2>
      <p>Если заметила ошибку в статье или хочешь задать вопрос о сервисе, напиши на <a href={`mailto:${LEGAL_EMAIL}`}>{LEGAL_EMAIL}</a>. Для правки статьи достаточно ссылки и описания ошибки.</p>
      <p>ИП {LEGAL_NAME}<br />ИНН {LEGAL_INN}</p>
      <p><a href="/privacy/">Политика конфиденциальности</a> · <a href="/terms/">Условия использования</a></p>
    </div>
  </GuideFrame>;
}
