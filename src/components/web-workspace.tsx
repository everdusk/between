"use client";

import { BrandLogo } from "./brand-logo";
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  CircleUser,
  NotebookPen,
  PenLine,
  Waves,
  LockKeyhole,
  Bookmark,
} from "lucide-react";
import { useI18n } from "./locale-provider";
import "./web-workspace.css";

export const sections = {
  week: [Waves, "deskOverview"],
  journal: [PenLine, "deskEntries"],
  reflection: [NotebookPen, "deskReflection"],
  topics: [Bookmark, "deskTherapy"],
  sessions: [CalendarDays, "tabSessions"],
  account: [CircleUser, "accountOpen"],
} as const;
export type SectionId = keyof typeof sections;

const ComposerSlot = createContext<{ section: SectionId; host: HTMLDivElement | null } | null>(null);

export function WorkspaceComposer({ section, children }: { section: "journal" | "topics"; children: ReactNode }) {
  const slot = useContext(ComposerSlot);
  return slot?.host && slot.section === section ? createPortal(children, slot.host) : null;
}

export function WebWorkspace({
  inMessenger,
  homeHref,
  section,
  onSection,
  pages,
  headerTools,
  blocked,
  footer,
  personal,
  hideReflection,
  guestBanner,
  accountOnly,
}: {
  inMessenger: boolean;
  guestBanner?: ReactNode;
  homeHref?: string;
  section: SectionId;
  onSection: (id: SectionId) => void;
  pages: Record<SectionId, ReactNode>;
  headerTools: ReactNode;
  blocked: ReactNode;
  footer: ReactNode;
  personal: boolean;
  hideReflection?: boolean;
  accountOnly?: boolean;
}) {
  const { t } = useI18n();
  const main = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [composerHost, setComposerHost] = useState<HTMLDivElement | null>(null);
  const gated = Boolean(blocked);
  useLayoutEffect(() => {
    const root = frame.current;
    if (!root) return;
    const nav = root.querySelector<HTMLElement>(".desk-nav");
    const bottom = root.querySelector<HTMLElement>(".desk-content > footer");
    const measure = () => {
      root.style.setProperty("--desk-nav-height", (nav?.offsetHeight ?? 0) + "px");
      root.style.setProperty("--desk-footer-height", (bottom?.offsetHeight ?? 0) + "px");
      root.style.setProperty("--desk-composer-height", (composerHost?.offsetHeight ?? 0) + "px");
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (nav) observer.observe(nav, { box: "border-box" });
    if (bottom) observer.observe(bottom, { box: "border-box" });
    if (composerHost) observer.observe(composerHost, { box: "border-box" });
    return () => observer.disconnect();
  }, [composerHost, gated, inMessenger]);
  const label = (id: SectionId) =>
    t(id === "topics" && personal ? "deskPersonal" : sections[id][1]);
  const ids = (Object.keys(sections) as SectionId[]).filter(
    (id) => id !== "sessions" || !personal,
  );
  const navIds = ids.filter(id => !(hideReflection && id === "reflection"));
  function navigate(id: SectionId) {
    onSection(id);
    main.current?.scrollTo({ top: 0 });
    content.current?.scrollTo({ top: 0 });
  }
  const nav = !blocked && (
    <nav className="desk-nav" aria-label={t("sections")}>
      {navIds.map((id) => {
        const restricted = guestBanner && id !== "week" && id !== "journal" && id !== "account";
        const Icon = restricted ? LockKeyhole : sections[id][0];
        return (
          <button
            key={id}
            aria-label={restricted ? label(id) + " — после регистрации" : undefined}
            aria-current={section === id ? "page" : undefined}
            onClick={() => navigate(id)}
          >
            <Icon aria-hidden />
            {label(id)}
          </button>
        );
      })}
    </nav>
  );
  return (
    <ComposerSlot.Provider value={{ section, host: gated ? null : composerHost }}>
    <div ref={frame} className="desk-frame" data-diary={blocked ? undefined : ""} data-messenger={inMessenger ? "" : undefined}>
      {blocked && <header className="desk-header">
        <span className="font-display text-xl font-semibold">
          {homeHref ? (
            <a href={homeHref} aria-label={`Between — ${t("deleteHome")}`}><BrandLogo /></a>
          ) : <BrandLogo />}
        </span>
        {headerTools}
      </header>}
      {!inMessenger && nav}
      <div ref={content} className="desk-content" key={blocked ? "gate" : "diary"}>
      <main ref={main} className="desk-main">
        <div className="desk-page">
          {blocked || (
            <>
              {section !== "account" && guestBanner}
              {ids.filter(id =>
                id === "account" || (!accountOnly && (!guestBanner || id === "week" || id === "journal"))
              ).map((id) => (
                <div key={id} className="desk-section" hidden={id !== section}>
                  {section === id && id !== "journal" && <h1 className={inMessenger && navIds.includes(id) ? "sr-only" : "mb-5 font-display text-2xl sm:text-3xl"}>
                    {label(id)}
                  </h1>}
                  {(section === id ||
                    id === "journal" ||
                    id === "reflection" ||
                    id === "topics") &&
                    pages[id]}
                </div>
              ))}
            </>
          )}
        </div>
      </main>
      {footer}
      </div>
      <div ref={setComposerHost} className="desk-composer-slot" />
      {inMessenger && nav}
    </div>
    </ComposerSlot.Provider>
  );
}
