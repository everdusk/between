"use client";

import { useI18n } from "@/components/locale-provider";
import { feelingFill } from "@/lib/spectrum";
import { PICKER_FEELINGS, type Feeling } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Smile } from "lucide-react";
import { Button } from "@/components/ui/button";

interface FeelingPickerProps {
  children: ReactNode;
  value: Feeling[];
  onChange: (value: Feeling[]) => void;
  disabled?: boolean;
  inline?: boolean;
}

export function FeelingPicker({ value, onChange, disabled, inline, children }: FeelingPickerProps) {
  const { t, feeling: feelingLabel } = useI18n();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      const button = event.target instanceof Element && event.target.closest("button");
      if (!button || (button !== triggerRef.current && !document.getElementById(panelId)?.contains(button))) setOpen(false);
    };
    document.addEventListener("click", dismiss);
    return () => document.removeEventListener("click", dismiss);
  }, [open, panelId]);

  function closePicker() {
    setOpen(false);
    triggerRef.current?.focus();
  }
  const extras = value.filter(
    (feeling) => !PICKER_FEELINGS.includes(feeling as (typeof PICKER_FEELINGS)[number]),
  );
  const options: Feeling[] = [...PICKER_FEELINGS, ...extras];

  function toggle(feeling: Feeling) {
    if (value.includes(feeling)) {
      onChange(value.filter((item) => item !== feeling));
      return;
    }
    onChange([...value, feeling]);
  }

  return (
    <div className={inline ? "flex flex-col-reverse gap-2" : "space-y-3"} onKeyDown={(event) => { if (event.key === "Escape" && open) { event.stopPropagation(); closePicker(); } }}>
      <div data-field-surface={inline ? "" : undefined} className={inline ? "desk-composer-field" : "flex items-center gap-2 has-[>textarea]:items-start"}>
        <Button ref={triggerRef} type="button" variant={inline ? "ghost" : "outline"} size={inline ? "sm" : "icon"} className={cn("relative", inline && "desk-composer-mood size-10 p-0")} disabled={disabled}
          aria-label={[t("feelingsGroup"), ...value.map(feelingLabel)].join(", ")}
          aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((current) => !current)}>
          <Smile aria-hidden className={inline ? "size-5" : undefined} />
          {value.length > 0 && (
            <span aria-hidden className="absolute bottom-1 flex gap-0.5">
              {value.slice(0, 3).map(f => <span key={f} className="size-1 rounded-full" style={{ background: feelingFill(f) }} />)}
            </span>
          )}
        </Button>
        {children}
      </div>
      {open && <div id={panelId} className="feeling-choice-panel rounded-2xl p-2">
      <div className="grid grid-cols-2 gap-1 sm:grid-cols-3" role="group" aria-label={t("feelingsGroup")}>
      {options.map((feeling) => {
        const active = value.includes(feeling);
        return (
          <button
            key={feeling}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => toggle(feeling)}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl px-2.5 py-2 text-start text-sm select-none disabled:opacity-50"
          >
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-full"
              style={{ background: feelingFill(feeling) }}
            />
            {feelingLabel(feeling)}
            {active && <Check aria-hidden className="ms-auto size-4 shrink-0" />}
          </button>
        );
      })}
      </div>
      </div>}
    </div>
  );
}
