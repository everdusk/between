import type { Metadata } from "next";
import { rates } from "./landing-rates";

/** The published landing uses the apex. The www alias redirects here. */
export const LANDING_ORIGIN = "https://feelbetween.app";

export const LANDING_TITLE = "Between — ИИ-психолог онлайн в Telegram и MAX, поддержка 24/7";

export const LANDING_DESCRIPTION =
  "Поговори с Between о расставании, тревоге или самокритике. ИИ-бот помогает разобраться в чувствах и автоматически ведёт дневник эмоций. Начать можно бесплатно.";

export const LANDING_OG_IMAGE = "/landing/og.png";

export const landingMetadata: Metadata = {
  metadataBase: new URL(LANDING_ORIGIN),
  title: { absolute: LANDING_TITLE },
  description: LANDING_DESCRIPTION,
  applicationName: "Between",
  alternates: { canonical: "/" },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: LANDING_ORIGIN,
    siteName: "Between",
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    images: [
      {
        url: LANDING_OG_IMAGE,
        width: 1200,
        height: 630,
        alt: LANDING_TITLE,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    images: [LANDING_OG_IMAGE],
  },
  // The journal has its own languages. Chrome's translate bar otherwise paints a faint "Google" strip on the dark page.
  other: { google: "notranslate" },
};

/** Structured data for the public page. The Mini App is the same document, so the graph stays about the site. */
export function landingJsonLd(): string {
  const url = `${LANDING_ORIGIN}/`;
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization", "@id": url + "#organization", name: "Between", url,
        logo: url + "icon.png",
        sameAs: ["https://t.me/BetweenJournalBot", "https://max.ru/se14938561_bot"],
      },
      {
        "@type": "SoftwareApplication", name: "Between", url, inLanguage: "ru",
        operatingSystem: "Android, iOS, Windows, macOS", applicationCategory: "LifestyleApplication",
        description: LANDING_DESCRIPTION, publisher: { "@id": url + "#organization" },
        offers: [{ name: "Первые 10 ответов от Between", price: 0 }, ...rates.map(rate => ({
          name: rate.ru, price: rate.price,
        }))].map(offer => ({ "@type": "Offer", ...offer, priceCurrency: "RUB", url: url + "#offer" })),
      },
      {
        "@type": "WebSite",
        name: "Between",
        url,
        inLanguage: "ru",
        description: LANDING_DESCRIPTION,
      },
      {
        "@type": "WebPage",
        name: LANDING_TITLE,
        url,
        inLanguage: "ru",
        description: LANDING_DESCRIPTION,
        isPartOf: { "@type": "WebSite", name: "Between", url },
      },
    ],
  });
}
