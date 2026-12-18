import type { Metadata } from "next";
import { DeleteData } from "@/components/delete-data";

export const metadata: Metadata = {
  title: { absolute: "Удалить мои данные — Between" },
  description: "Удаление аккаунта, дневника, истории переписки и памяти бота с серверов Between.",
  robots: { index: false, follow: false },
};

export default function DeletePage() {
  return <DeleteData />;
}
