import { LegalDocument } from "@/components/legal-document";
import { legalMetadata } from "@/lib/legal";

export const metadata = legalMetadata(
  "privacy",
  "Как ИП Ляторовская Анастасия Борисовна обрабатывает данные на сайте feelbetween.app, в диалогах с ИИ-ботом и дневнике Between в Telegram и MAX.",
);

export default function PrivacyPage() {
  return <LegalDocument kind="privacy" />;
}
