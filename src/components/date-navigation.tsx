"use client";

import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import "./date-navigation.css";

export type DateNavigationItem = {
  id: string;
  label: string;
  content: ReactNode;
  current?: boolean;
  disabled?: boolean;
};

function updateFades(scroller: HTMLElement) {
  const rail = scroller.firstElementChild?.getBoundingClientRect();
  if (!rail) return;
  const viewport = scroller.getBoundingClientRect();
  scroller.style.setProperty("--date-fade-left", `${Math.min(32, Math.max(0, viewport.left - rail.left))}px`);
  scroller.style.setProperty("--date-fade-right", `${Math.min(32, Math.max(0, rail.right - viewport.right))}px`);
}

export function DateNavigation({ label, items, selected, onSelect, variant, labelAction }: {
  label: string;
  items: DateNavigationItem[];
  selected: string;
  onSelect: (id: string) => void;
  variant: "day" | "week";
  labelAction?: ReactNode;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const alignment = useRef<{ selected: string; first: string | undefined; width: number }>(null);
  const drag = useRef<{ id: number; x: number; scrollLeft: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const first = items[0]?.id;

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    function align() {
      const current = selectedRef.current;
      if (!viewport || !current || viewport.clientWidth === 0) return;
      const { clientWidth: width } = viewport;
      const previous = alignment.current;
      if (!previous || previous.selected !== selected || previous.first !== first || previous.width !== width) {
        const view = viewport.getBoundingClientRect();
        const cell = current.getBoundingClientRect();
        const smooth = previous?.first === first && previous?.width === width &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        viewport.scrollBy({ left: cell.left + cell.width / 2 - view.left - view.width / 2, behavior: smooth ? "smooth" : "auto" });
        alignment.current = { selected, first, width };
      }
      updateFades(viewport);
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, [first, selected]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const next = items[items.findIndex(item => item.id === selected) + ((event.key === "ArrowRight") !== rtl ? 1 : -1)];
    event.preventDefault();
    if (!next || next.disabled) return;
    onSelect(next.id);
    requestAnimationFrame(() => selectedRef.current?.focus({ preventScroll: true }));
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    drag.current = { id: event.pointerId, x: event.clientX, scrollLeft: event.currentTarget.scrollLeft, moved: false };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || event.pointerId !== start.id || !(event.buttons & 1)) return;
    const dx = event.clientX - start.x;
    if (!start.moved && Math.abs(dx) < 5) return;
    if (!start.moved) {
      start.moved = true;
      suppressClick.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset.dragging = "";
    }
    event.currentTarget.scrollLeft = start.scrollLeft - dx;
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    delete event.currentTarget.dataset.dragging;
    drag.current = null;
  }

  return (
    <div className="date-navigation" data-variant={variant}>
      {labelAction && <div className="date-navigation-label">{labelAction}</div>}
      <div
        ref={viewportRef}
        className="date-navigation-viewport"
        role="group"
        aria-label={label}
        onScroll={event => updateFades(event.currentTarget)}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onClickCapture={event => {
          if (!suppressClick.current) return;
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
        }}
      >
        <div className="date-navigation-items">
          {items.map(item => {
            const active = item.id === selected;
            return (
              <button
                type="button"
                key={item.id}
                ref={active ? selectedRef : undefined}
                className="date-navigation-cell tabular focus-visible:ring-4 focus-visible:ring-ring/25"
                aria-label={item.label}
                aria-current={item.current ? "date" : undefined}
                aria-pressed={active}
                tabIndex={active ? 0 : -1}
                disabled={item.disabled}
                onClick={() => onSelect(item.id)}
              >
                {item.content}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
