"use client";

import { useEffect, useState } from "react";
import { GlassPanel } from "@/components/ui/glass-panel";
import { useI18n } from "@/components/locale-provider";
import { SessionRhythm } from "@/components/session-rhythm";
import { dateKeysBetween, formatDayLabel, toDateKey } from "@/lib/dates";
import { clockLabel, nextWeeklyOccurrence, onceSessionDate, planPreview } from "@/lib/session-plan";
import type { SessionPlan } from "@/lib/types";

interface SessionsPanelProps {
  plan: SessionPlan | null;
  onSavePlan: (plan: Omit<SessionPlan, "updatedAt">) => boolean;
  disabled?: boolean;
}

/** The next meeting that has not happened yet, or null. */
function upcomingSession(plan: SessionPlan | null, now: Date): Date | null {
  if (!plan) return null;
  if (plan.mode === "once") {
    const at = onceSessionDate(plan);
    return at && at.getTime() >= now.getTime() ? at : null;
  }
  return nextWeeklyOccurrence(plan, now);
}

export function SessionsPanel({
  plan,
  onSavePlan,
  disabled,
}: SessionsPanelProps) {
  const { t, locale, count } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const todayKey = toDateKey(now);
  const upcoming = upcomingSession(plan, now);
  const upcomingAt = upcoming?.getTime() ?? null;
  useEffect(() => {
    if (upcomingAt === null) return;
    const delay = upcomingAt - Date.now() + 1000;
    if (delay <= 0 || delay > 8 * 24 * 60 * 60 * 1000) return;
    const timer = window.setTimeout(() => setNow(new Date()), delay);
    return () => window.clearTimeout(timer);
  }, [upcomingAt]);
  const upcomingKey = upcoming ? toDateKey(upcoming) : null;
  const daysUntil = upcomingKey ? dateKeysBetween(todayKey, upcomingKey).length - 1 : null;

  return (
    <div className="space-y-4">
      <GlassPanel className="space-y-2 p-5 text-foreground sm:p-6">
          <h2 className="diary-card-title">{t("nextSession")}</h2>
          {upcoming && upcomingKey ? (
            <>
              <time dateTime={upcomingKey} className="tabular block text-2xl leading-tight sm:text-3xl">
                {formatDayLabel(upcomingKey, locale)}
              </time>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span className="tabular">
                  {clockLabel(upcoming)}
                </span>
                <span aria-hidden>·</span>
                <span>
                  {daysUntil === 0
                    ? t("todayTitle")
                    : t("inDays", { days: count(daysUntil ?? 0, "day") })}
                </span>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {plan?.mode === "once" ? planPreview(plan, locale, t, now) : t("noSchedule")}
            </p>
          )}
      </GlassPanel>

      <SessionRhythm
        plan={plan}
        onSavePlan={onSavePlan}
        disabled={disabled}
      />
    </div>
  );
}
