import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { BackButton } from "@/components/ui/back-button";
import { Button } from "@/components/ui/button";

type DateStep = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
};

export function DateNavigation({ previous, next, children, action }: {
  previous: DateStep;
  next: DateStep;
  children: ReactNode;
  action: ReactNode;
}) {
  const hasAction = Boolean(action);
  const columns = hasAction ? "grid-cols-[auto_minmax(0,1fr)_auto_auto]" : "grid-cols-[auto_minmax(0,1fr)_auto]";
  return (
    <div className={`grid items-center gap-x-0.5 text-center ${columns}`}>
      <BackButton {...previous} />
      <div className="tabular min-w-0 text-xl leading-tight text-foreground sm:text-2xl">{children}</div>
      <Button type="button" variant="ghost" size="icon" aria-label={next.label} disabled={next.disabled} onClick={next.onClick}>
        <ChevronRight aria-hidden className="rtl:scale-x-[-1]" />
      </Button>
      {hasAction && <div className="justify-self-end">{action}</div>}
    </div>
  );
}
