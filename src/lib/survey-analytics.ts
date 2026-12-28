import type { AuthOperation } from "./registration-errors";
import type { MessengerChoice } from "./intro-messengers";
import { analyticsStaysQuiet, deviceToken, webDeviceHeaders } from "./analytics-client";
import { YANDEX_METRIKA_ID } from "./landing";

export type SurveyAction = "view" | "advance" | "back" | "login" | "finish";
export type RegistrationStep = "form_view" | "email_started" | "email_submitted" | "code_requested" | "code_submitted" | "email_registered" | "oauth_started" | "messenger_started" | "messenger_link_received" | "signed_in" | "error" | "result_view";
export type RegistrationMethod = "form" | "email" | "password" | "telegram" | "max" | "yandex";
export function registrationHeaders(context: { attempt: string; source: "survey" | "direct" } | null, locale: string): Record<string, string> {
  if (!context || analyticsStaysQuiet()) return {};
  const device = deviceToken();
  return device ? {
    ...webDeviceHeaders(device),
    "X-Between-Attempt": context.attempt,
    "X-Between-Source": context.source,
    "X-Between-Locale": locale === "en" ? "en" : "ru",
  } : {};
}
export type SurveyEvent =
  | { event: "web_registration_step"; attempt: string; source: "survey" | "direct"; stage: RegistrationStep; method: RegistrationMethod; operation?: AuthOperation; reason?: string }
  | { event: "web_landing_start"; messenger?: "telegram" | "max"; placement: "hero" | "footer" | `guide_${keyof typeof import("./guides").guides}` }
  | { event: "web_survey_step"; action: SurveyAction; question: string; attempt: string; sequence: number; messengers?: MessengerChoice[] };

export function trackSurvey(detail: SurveyEvent, locale: string) {
  if (analyticsStaysQuiet()) return;
  if (detail.event === "web_landing_start") {
    const { ym } = window as Window & {
      ym?: (id: number, method: "reachGoal", goal: string, params: { placement: string; messenger?: string }) => void;
    };
    ym?.(YANDEX_METRIKA_ID, "reachGoal", "web_onboarding_start", { placement: detail.placement, messenger: detail.messenger });
    if (process.env.NEXT_PUBLIC_STATIC_LANDING === "1") return;
  }
  const device = deviceToken();
  if (!device) return;
  void fetch("/api/analytics", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...webDeviceHeaders(device) },
    keepalive: true,
    body: JSON.stringify({ ...detail, locale: locale === "en" ? "en" : "ru" }),
  }).catch(() => undefined);
}
