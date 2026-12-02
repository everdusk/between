"use client";

import { useEffect, useState } from "react";
import { BookOpen, Check, ChevronDown } from "lucide-react";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { FieldSelect } from "./ui/field-select";
import { useI18n } from "./locale-provider";
import { formatDayLabel, formatTime } from "@/lib/dates";
import { feelingFill } from "@/lib/spectrum";
import { requestBrief } from "@/lib/journal-api";
import { entriesForTheme, visibleTopic } from "@/lib/themes";
import {
  readReview,
  reviewChangeAnswer,
  reviewChangeId,
  reviewReportStamps,
  unreviewedChanges,
  type ReviewEvent,
  type ReviewFacts,
} from "@/lib/theme-review";
import type { JournalEntry, SessionTheme, ThemeLink } from "@/lib/types";

export type SaveReview = (id: string, event: ReviewEvent) => boolean;

function Sources({ notes }: { notes: JournalEntry[] }) {
  const { locale } = useI18n();
  return notes.map((n) => (
    <details key={n.id} className="mt-2 text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        {formatDayLabel(n.date, locale)} · {n.body.slice(0, 55)}
      </summary>
      <p className="diary-quote mt-2 whitespace-pre-wrap">{n.body}</p>
      {n.reflection && (
        <p className="mt-2 whitespace-pre-wrap">
          {[n.reflection.answer, n.reflection.insight]
            .filter(Boolean)
            .join("\n")}
        </p>
      )}
    </details>
  ));
}

function WeekObservation({ text, notes }: { text: string; notes: JournalEntry[] }) {
  const { count, feeling } = useI18n();
  const moods = [...new Set(notes.flatMap(note => note.feelings))];
  return (
    <details className="group py-1">
      <summary className="flex cursor-pointer list-none items-start gap-3 rounded-xl px-2 py-3 text-start [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block leading-relaxed">{text}</span>
          <span className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            {moods.length ? (
              <span className="inline-flex gap-0.5" title={moods.map(feeling).join(", ")}>
                {moods.map(f => (
                  <span key={f} aria-hidden className="h-2 w-1.5 rounded-full" style={{ backgroundColor: feelingFill(f) }} />
                ))}
              </span>
            ) : <BookOpen aria-hidden className="size-3.5" />}
            {count(notes.length, "note")}
          </span>
        </span>
        <ChevronDown aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" />
      </summary>
      <ReviewEntries notes={notes} className="mx-2 mb-3" />
    </details>
  );
}

function ReviewEntries({ notes, className = "" }: { notes: JournalEntry[]; className?: string }) {
  const { locale, feeling } = useI18n();
  return (
      <ul className={className + " space-y-4 rounded-2xl bg-foreground/[0.04] p-4"}>
        {notes.map(note => (
          <li key={note.id} className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{formatDayLabel(note.date, locale)} · {formatTime(note.createdAt, locale)}</span>
              {note.feelings.map(f => (
                <span key={f} className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: feelingFill(f) }} />
                  {feeling(f)}
                </span>
              ))}
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{note.body}</p>
            {(note.reflection?.answer || note.reflection?.insight) && (
              <p className="diary-quote whitespace-pre-wrap text-sm">
                {[note.reflection.answer, note.reflection.insight].filter(Boolean).join("\n")}
              </p>
            )}
          </li>
        ))}
      </ul>
  );
}

function Answer({
  question,
  save,
  compact = false,
}: {
  question: string;
  save: (text: string) => boolean;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  return (
    <form
      className={compact ? "space-y-3" : "mt-3 space-y-2"}
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && save(text.trim())) setText("");
      }}
    >
      <label className="block space-y-2">
        <span>{question}</span>
        <Textarea
          className="resize-none"
          value={text}
          maxLength={4000}
          required
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <Button type="submit" size="sm" variant={compact ? "secondary" : "default"} disabled={!text.trim()}>
        {t(compact ? "saveSchedule" : "saveSession")}
      </Button>
    </form>
  );
}

function ReviewChangeCard({
  change, sources, conclusion, answered, dismiss, save,
}: {
  change: { text: string; question: string };
  sources: JournalEntry[];
  conclusion?: string;
  answered: boolean;
  dismiss: () => void;
  save: (text: string) => boolean;
}) {
  const { count, t } = useI18n();
  const [adding, setAdding] = useState(false);
  return (
    <article className="space-y-2 py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 leading-relaxed">{change.text}</p>
        <Button size="icon-sm" variant="ghost" className="-me-1" aria-label={`${t("reviewSeen")} · ${change.text}`} onClick={dismiss}>
          <Check />
        </Button>
      </div>
      <details className="group">
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-xl py-2 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
          <BookOpen aria-hidden className="size-4 shrink-0" />
          <span className="flex-1">{count(sources.length, "note")}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180" />
        </summary>
        <ReviewEntries notes={sources} />
        {(conclusion || (!answered && change.question)) && (
          <div className="mt-4 space-y-2 border-t border-[color:var(--glass-border)] pt-3">
            <h4 className="text-sm font-medium">{t("reviewChange")}</h4>
            {conclusion ? <p className="text-sm leading-relaxed">{conclusion}</p>
              : adding ? <Answer question={change.question} save={save} compact />
                : <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>{t("reviewAddAnswer")}</Button>}
          </div>
        )}
      </details>
    </article>
  );
}

export function ThemeReflection({
  themes,
  entries,
  links,
  selected,
  onSelect,
  save,
}: {
  themes: SessionTheme[];
  entries: JournalEntry[];
  links: ThemeLink[];
  selected: string;
  onSelect: (id: string) => void;
  save: SaveReview;
}) {
  const { t, locale } = useI18n();
  const topics = themes
    .filter(visibleTopic)
    .sort(
      (a, b) =>
        Number(a.dismissed) - Number(b.dismissed) ||
        b.lastSeen.localeCompare(a.lastSeen),
    );
  const theme = topics.find((t) => t.id === selected) ?? topics[0];
  if (!theme)
    return <p className="glass rounded-3xl p-5">{t("reviewNoTopics")}</p>;
  const question = t("reviewThought");
  return (
    <section className="glass space-y-4 rounded-3xl p-5 [overflow-wrap:anywhere]">
      <FieldSelect
        label={t("themes")}
        triggerClassName="field-select-trigger w-full"
        value={theme.id}
        onChange={onSelect}
        options={topics.map((row) => ({ value: row.id, label: row.title }))}
      />
      <Sources notes={entriesForTheme(theme, entries, links)} />
      {(theme.review ?? [])
        .filter((e) => e.text)
        .map((e) => (
          <div key={e.id} className="space-y-1 text-sm">
            <p className="text-muted-foreground">
              {formatDayLabel(e.at.slice(0, 10), locale)} ·{" "}
              {e.question || theme.title}
            </p>
            <p className="whitespace-pre-wrap">{e.text}</p>
            {(e.entryId || e.beforeId) && (
              <Sources
                notes={entries.filter(
                  (n) => n.id === e.entryId || n.id === e.beforeId,
                )}
              />
            )}
          </div>
        ))}
      <Answer
        key={theme.id}
        question={question}
        save={(text) =>
          save(theme.id, {
            id: crypto.randomUUID(),
            kind: "note",
            at: new Date().toISOString(),
            question,
            text,
          })
        }
      />
    </section>
  );
}

type ReviewProps = {
  entries: JournalEntry[];
  current: JournalEntry[];
  themes: SessionTheme[];
  facts: ReviewFacts;
  saved?: { stamp: string; text: string };
  saveSummary: (
    key: string,
    text: string,
    stamp: string,
    pilot: boolean,
  ) => boolean;
  initData: string;
  maxInitData: string;
  save: SaveReview;
  period: string;
};

export function WeeklyReview({
  entries,
  current,
  themes,
  facts,
  initData,
  maxInitData,
  save,
  period,
  saved,
  saveSummary,
}: ReviewProps) {
  const { locale, t } = useI18n();
  const body = JSON.stringify(facts);
  const { evidence, full: stamp } = reviewReportStamps(period, locale, facts);
  const [reply, setReply] = useState<{ stamp: string; text: string; checked: boolean } | null>(
    null,
  );
  const [retry, setRetry] = useState(0);
  const hasFacts = facts.notes.length > 0;
  useEffect(() => {
    if (!hasFacts || saved?.stamp === stamp) return;
    let alive = true;
    const timer = setTimeout(() => {
      void requestBrief(
        initData,
        body,
        stamp,
        locale,
        "review",
        maxInitData,
      ).then((result) => {
        if (!alive) return;
        const text = result.ok ? (result.text ?? "") : "";
        const parsed = readReview(text, JSON.parse(body));
        const checked = Boolean(parsed && result.ok && result.reason !== "review_unverified");
        if (parsed && checked) {
          saveSummary(period, JSON.stringify(parsed), stamp, true);
        }
        setReply({ stamp, text, checked });
      });
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [
    body,
    stamp,
    hasFacts,
    initData,
    locale,
    maxInitData,
    retry,
    period,
    saveSummary,
    saved?.stamp,
  ]);
  const currentSaved = saved?.stamp === stamp ? saved : undefined;
  const currentReply = reply?.stamp === stamp ? reply : undefined;
  const resultText = currentSaved?.text ?? currentReply?.text ?? null;
  const settled = resultText !== null;
  const checked = Boolean(currentSaved || currentReply?.checked);
  const report = settled ? readReview(resultText, facts) : null;
  const notes = (ids: string[]) =>
    ids.flatMap((id) => entries.find((n) => n.id === id) ?? []);
  const section = "glass space-y-3 rounded-3xl p-5 [overflow-wrap:anywhere]";
  const refreshingAnswer = !checked && saved?.stamp.startsWith(evidence)
    ? readReview(saved.text, facts)?.changes
    : undefined;
  const changes = unreviewedChanges(checked ? report?.changes ?? [] : refreshingAnswer ?? [], themes);
  useEffect(() => {
    if (!checked || !resultText) return;
    const observed = unreviewedChanges(readReview(resultText, JSON.parse(body))?.changes ?? [], themes);
    for (const c of observed) {
      const id = "observed:" + (c.before ?? "") + ":" + c.after;
      if (
        themes.find((t) => t.id === c.theme)?.review?.some((e) => e.id === id)
      )
        continue;
      save(c.theme, {
        id,
        kind: "observed",
        at: new Date().toISOString(),
        entryId: c.after,
        beforeId: c.before ?? undefined,
        question: c.question,
        text: c.text,
      });
    }
  }, [checked, resultText, body, save, themes]);
  const returned = themes.flatMap((theme) =>
    (theme.review ?? [])
      .filter(
        (e) => e.kind === "returned" && current.some((n) => n.id === e.entryId),
      )
      .map((event) => ({ theme, event })),
  );
  return (
    <>
      {hasFacts && (!checked || (report?.lines.length ?? 0) > 0) && (
        <section className={section}>
          <h3 className="diary-card-title">{t("reviewWeek")}</h3>
          {report && report.lines.length > 0 && (
            <div className="divide-y divide-[color:var(--glass-border)] border-t border-[color:var(--glass-border)]">
              {report.lines.map(row => (
                <WeekObservation key={row.entries.join() + row.text} text={row.text} notes={notes(row.entries)} />
              ))}
            </div>
          )}
          {!settled && <p role="status">{t("formulating")}</p>}
          {settled && !checked && (
            <Button variant="ghost" onClick={() => setRetry((n) => n + 1)}>
              {t("accessRetry")}
            </Button>
          )}
        </section>
      )}
      {changes.length > 0 && (
        <section className={section}>
          <h3 className="diary-card-title">{t("reviewSuccesses")}</h3>
          <div className="divide-y divide-[color:var(--glass-border)]">
            {changes.map((c) => {
              const theme = themes.find((t) => t.id === c.theme);
              const id = reviewChangeId(c.before, c.after);
              const answer = reviewChangeAnswer(theme?.review, id);
              if (!theme) return null;
              const previousAnswer = answer && (answer.success || answer.id === id) ? answer.text : undefined;
              const conclusion = refreshingAnswer ? previousAnswer : c.conclusion ?? previousAnswer;
              return (
                <ReviewChangeCard
                  key={theme.id + id}
                  change={{ text: c.text, question: c.question }}
                  sources={notes(c.before ? [c.before, c.after] : [c.after])}
                  conclusion={conclusion?.trim() === c.text ? undefined : conclusion}
                  answered={Boolean(answer)}
                  dismiss={() => save(theme.id, {
                    id: id + ":seen",
                    kind: "seen",
                    at: new Date().toISOString(),
                    entryId: c.after,
                    beforeId: c.before ?? undefined,
                    afterQuote: c.afterQuote,
                  })}
                  save={(text) => save(theme.id, {
                    kind: "note",
                    id,
                    at: new Date().toISOString(),
                    entryId: c.after,
                    beforeId: c.before ?? undefined,
                    question: c.question,
                    text,
                  })}
                />
              );
            })}
          </div>
        </section>
      )}
      {returned.map(({ theme, event }) => (
        <section key={event.id} className={section}>
          <h3 className="diary-card-title">
            {t("reviewReturned", { topic: theme.title })}
          </h3>
          {event.text && (
            <>
              <p>{t("reviewPreviously")}</p>
              <p className="diary-quote">{event.text}</p>
            </>
          )}
          <Sources notes={notes(event.entryId ? [event.entryId] : [])} />
        </section>
      ))}
    </>
  );
}
