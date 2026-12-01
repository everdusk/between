"use client";

import { CalendarDays, ChevronDown, Clock } from "lucide-react";
import { cn } from "@/lib/utils";

type ThemeDateInputProps = React.ComponentProps<"input"> & {
  /** Human text shown on the trigger. The native picker sits on top, invisible. */
  display: string;
  tone?: "default" | "ink";
};

/**
 * System date and time pickers render in black or white with a US-only layout.
 * The visible pill carries the localized text; the native input keeps the picker.
 */
export function ThemeDateInput({
  className,
  type = "date",
  display,
  tone = "default",
  disabled,
  ...props
}: ThemeDateInputProps) {
  const Icon = type === "time" ? Clock : CalendarDays;
  return (
    <span
      data-field-surface
      className={cn(
        "relative inline-flex h-11 items-center gap-2.5 rounded-full border pe-3.5 ps-4 text-sm",
        tone === "ink"
          ? "theme-date-ink border-ink-foreground/25 bg-ink-foreground/[0.07] text-ink-foreground"
          : "control-secondary",
        disabled && "opacity-50",
        className,
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0 opacity-70" />
      <span className="tabular font-medium whitespace-nowrap">{display}</span>
      <ChevronDown aria-hidden className="size-3.5 shrink-0 opacity-50" />
      <input
        type={type}
        disabled={disabled}
        className="native-overlay disabled:cursor-not-allowed"
        {...props}
      />
    </span>
  );
}
