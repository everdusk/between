"use client";

import { AcquisitionLink, useAcquisition } from "./acquisition-link";

export function MessengerActions({ en }: { en: boolean }) {
  return (
    <div className="chapter-messengers" role="group" aria-label={en ? "Open Between" : "Открыть Between"}>
      <AcquisitionLink className="bl-msg bl-tg" messenger="telegram"
        aria-label={en ? "Open chat in Telegram" : "Открыть чат в Telegram"}>
        Telegram
      </AcquisitionLink>
      <AcquisitionLink className="bl-msg bl-max" messenger="max"
        aria-label={en ? "Open Between in MAX" : "Открыть Between в MAX"}>
        MAX
      </AcquisitionLink>
    </div>
  );
}

export function QrCard({ svg, en }: { svg: string; en: boolean }) {
  const { qr } = useAcquisition();
  return (
    <a className="offer-qr" href="/open">
      <span className="offer-qr-code" aria-hidden dangerouslySetInnerHTML={{ __html: qr ?? svg }} />
      <span>{en ? "Scan to choose Telegram or MAX" : "Наведи камеру и выбери Telegram или MAX"}</span>
    </a>
  );
}
