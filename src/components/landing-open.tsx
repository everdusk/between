"use client";

import { BrandLogo } from "./brand-logo";
import { MessengerActions } from "./landing-messengers";
import { useI18n } from "./locale-provider";
import "./landing-chapters.css";

export function OpenFork() {
  const en = useI18n().locale === "en";
  return (
    <main className="chapter-page open-fork">
      <div>
        <BrandLogo />
        <h1>{en ? "Where would you like to chat?" : "Где тебе удобнее поговорить?"}</h1>
        <MessengerActions en={en} />
        <p>{en ? "Choose a messenger and tap “Start”." : "Выбери мессенджер и нажми «Старт»."}</p>
      </div>
    </main>
  );
}
