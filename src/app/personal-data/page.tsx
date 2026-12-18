import { LegalDocument } from "@/components/legal-document";
import { legalMetadata } from "@/lib/legal";

export const metadata = legalMetadata(
  "personal-data",
  "Отдельное согласие на обработку данных для ИИ-бота и дневника Between в Telegram и MAX. Состав данных, цели и порядок отзыва.",
);

export default function PersonalDataPage() {
  return <LegalDocument kind="personal-data" />;
}
