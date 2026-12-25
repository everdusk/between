"use client";

import { useI18n } from "@/components/locale-provider";

function Bar({ className }: { className: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function JournalSkeleton() {
  const { t } = useI18n();
  return (
    <div className="space-y-5" role="status" aria-label={t("loading")}>
      <div className="flex h-12 items-center justify-between gap-4" aria-hidden>
        <Bar className="h-3 w-1/5 rounded-full" />
        <Bar className="h-3 w-1/4 rounded-full" />
        <Bar className="h-12 w-1/3 rounded-full" />
      </div>
      <div className="glass space-y-5 rounded-3xl p-5" aria-hidden>
        <Bar className="h-5 w-2/5 rounded-full" />
        <div className="flex h-24 items-end justify-around">
          {[32, 54, 74, 46, 61, 85, 68].map(height => (
            <div key={height} className="skeleton w-[8%] rounded-full" style={{ height }} />
          ))}
        </div>
        <Bar className="h-3 w-2/3 rounded-full" />
      </div>
      <div className="glass space-y-4 rounded-3xl p-5" aria-hidden>
        <Bar className="h-5 w-1/3 rounded-full" />
        <Bar className="h-3 w-full rounded-full" />
        <Bar className="h-3 w-3/4 rounded-full" />
      </div>
    </div>
  );
}
