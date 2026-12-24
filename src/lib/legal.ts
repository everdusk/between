import type { Metadata } from "next";
import type { LocaleId } from "./i18n";
import { ATTRIBUTION_PRIVACY } from "./legal-attribution";
import { messengerDocuments } from "./messenger-documents";

export const LEGAL_INN = "770507475005";
export const LEGAL_NAME = "Ляторовская Анастасия Борисовна";
export const LEGAL_EMAIL = "help@between-journal.ru";
const domain = "feelbetween.app";

export type LegalKind = "terms" | "privacy" | "personal-data";
export type LegalSection = { heading: string; paragraphs: string[] };
export type LegalDoc = { title: string; updated: string; preface?: string[]; paragraphs?: string[]; sections: LegalSection[] };

export function legalMetadata(kind: LegalKind, description: string): Metadata {
  const title = messengerDocuments.ru[kind][0];
  const url = `https://${domain}/${kind}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: "Between", locale: "ru_RU" },
    twitter: { card: "summary", title, description },
  };
}

export function legalDocument(kind: LegalKind, locale: LocaleId): LegalDoc {
  const language = locale === "en" ? "en" : "ru";
  const en = language === "en";
  const [title, sections] = messengerDocuments[language][kind];
  return {
    title,
    updated: kind === "privacy"
      ? (en ? "Revision of 25 December 2026" : "Редакция от 25 декабря 2026 года")
      : (en ? "Revision of 18 December 2026" : "Редакция от 18 декабря 2026 года"),
    preface: [
      en ? `Individual entrepreneur ${LEGAL_NAME} · INN ${LEGAL_INN}` : `ИП ${LEGAL_NAME} · ИНН ${LEGAL_INN}`,
      ...(en ? ["English translation. The Russian text prevails in case of discrepancies."] : []),
    ],
    sections: sections.map(([heading, ...paragraphs], index) => ({
      heading: `${index + 1}. ${heading}`,
      paragraphs: paragraphs.map(text => text
        .replaceAll("{email}", LEGAL_EMAIL)
        .replaceAll("{domain}", domain)
        .replace("{attribution}", ATTRIBUTION_PRIVACY[language].paragraph.replace(/^8\.3\. /, ""))),
    })),
  };
}
