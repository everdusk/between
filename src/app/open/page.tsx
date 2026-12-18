import type { Metadata } from "next";
import { OpenFork } from "@/components/landing-open";

export const metadata: Metadata = {
  title: { absolute: "Где открыть Between" },
  description: "Выберите Telegram или MAX, чтобы открыть чат с ИИ-ботом Between.",
  alternates: { canonical: "/open" },
  robots: { index: false, follow: false },
};

export default function OpenPage() {
  return <OpenFork />;
}
