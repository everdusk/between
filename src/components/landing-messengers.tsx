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
  const { qr, ref } = useAcquisition();
  return (
    <a className="offer-qr" href={ref ? "/open/?ref=" + ref : "/open"}>
      <span className="offer-qr-code" aria-hidden>
        {/* Embed QR as an image. Never insert remote SVG into the document. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr || svg)} />
      </span>
      <span className="offer-qr-copy">
        <strong>{en ? "Open on your phone" : "Открой на телефоне"}</strong>
        <span>{en ? "Scan the QR code and choose Telegram or MAX." : "Наведи камеру на QR-код и выбери Telegram или MAX."}</span>
      </span>
    </a>
  );
}
