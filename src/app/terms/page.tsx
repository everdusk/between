import { LegalDocument } from "@/components/legal-document";
import { legalMetadata } from "@/lib/legal";

export const metadata = legalMetadata(
  "terms",
  "Условия использования ИИ-бота и дневника Between в Telegram и MAX. Бесплатный доступ, оплата, отмена подписки и возвраты.",
);

export default function TermsPage() {
  return <LegalDocument kind="terms" />;
}
