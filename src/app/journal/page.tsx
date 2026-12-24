import { JournalApp } from "./journal-app";
import type { Metadata } from "next";
import { DEFAULT_RUB_PRICE, DEFAULT_STAR_PRICE } from "@/lib/week-access";

export const metadata: Metadata = {
  title: "Мой дневник — Between",
  robots: { index: false, follow: true },
  alternates: { canonical: null },
};

export default function JournalPage() {
  return (
    <JournalApp
      starPrice={DEFAULT_STAR_PRICE}
      rubPrice={DEFAULT_RUB_PRICE}
    />
  );
}
