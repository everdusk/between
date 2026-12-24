import { WebApp } from "@/components/web-app";
import { DEFAULT_RUB_PRICE, DEFAULT_STAR_PRICE } from "@/lib/week-access";

export default function Home() {
  return <WebApp starPrice={DEFAULT_STAR_PRICE} rubPrice={DEFAULT_RUB_PRICE} />;
}
