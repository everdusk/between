import type { Metadata } from "next";
import { SubscribeGate } from "@/components/subscribe-checkout";

export const metadata: Metadata = {
  title: { absolute: "Подписка Between" },
  description: "Премиум Between на неделю, месяц или год. Оплата через СБП, чек на почту, без автопродления.",
  alternates: { canonical: "/subscribe" },
  robots: { index: false, follow: true },
};

export default function SubscribePage() {
  return <SubscribeGate />;
}
