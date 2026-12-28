"use client";

import { AcquisitionLink } from "./acquisition-link";
import { trackSurvey } from "@/lib/survey-analytics";
import type { guides } from "@/lib/guides";

export function GuideStart({ placement }: { placement: `guide_${keyof typeof guides}` }) {
  return <div className="guide-actions">
    <strong>Поговорить с Between</strong>
    {(["telegram", "max"] as const).map(messenger =>
      <AcquisitionLink key={messenger} className="guide-start" messenger={messenger}
        onClick={() => trackSurvey({ event: "web_landing_start", placement, messenger }, "ru")}>
        {messenger === "telegram" ? "Telegram" : "MAX"}
      </AcquisitionLink>)}
  </div>;
}
