import type { Metadata } from "next";
import { SubscribeGate } from "@/components/subscribe-checkout";

export const metadata: Metadata = {
  title: { absolute: "Подписка Between" },
  description: "Премиум Between на неделю, месяц или год. В Telegram и MAX можно оплатить картой или через СБП и подключить автопродление.",
  alternates: { canonical: "/subscribe" },
  robots: { index: false, follow: true },
};

export default function SubscribePage() {
  return <SubscribeGate />;
}
