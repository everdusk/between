"use client";

import { AcquisitionLink } from "./acquisition-link";
import { trackSurvey } from "@/lib/survey-analytics";
import type { guides } from "@/lib/guides";

export function GuideStart({ placement }: { placement: `guide_${keyof typeof guides}` }) {
  return <AcquisitionLink className="guide-start" messenger="telegram"
    onClick={() => trackSurvey({ event: "web_landing_start", placement }, "ru")}>
    Открыть Between в Telegram
  </AcquisitionLink>;
}
