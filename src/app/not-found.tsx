/* eslint-disable @next/next/no-html-link-for-pages -- Static error page. */
import { GuideFrame } from "@/components/journal-guide";

export default function NotFound() {
  return <GuideFrame>
    <header className="guide-title"><h1>Страница не найдена</h1></header>
    <div className="guide-prose glass-strong">
      <p>Проверь адрес или вернись <a href="/">на главную Between</a>.</p>
      <p>Если искала статью, загляни в <a href="/blog/">блог</a> или в раздел <a href="/guides/">о дневнике эмоций</a>.</p>
    </div>
  </GuideFrame>;
}
