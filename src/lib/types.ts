export const FEELINGS = [
  "тревожно",
  "спокойно",
  "злость",
  "грусть",
  "радость",
  "усталость",
  "стыд",
  "пусто",
  "напряжение",
  "тяжело",
] as const;

export type Feeling = (typeof FEELINGS)[number];

/** Feelings offered in the picker and the bot. «Тяжело» only keeps old 1–2 scores. */
export const PICKER_FEELINGS = [
  "тревожно",
  "спокойно",
  "злость",
  "грусть",
  "радость",
  "усталость",
  "стыд",
  "пусто",
  "напряжение",
] as const satisfies readonly Feeling[];

export type EntrySource = "app" | "bot" | "checkin";

export type CheckinSlot = "morning" | "day" | "evening";

export interface JournalEntry {
  reflection?: { feeling: Feeling | "unsure"; answer: string; insight: string };
  id: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
  updatedAt: string;
  body: string;
  feelings: Feeling[];
  tags: string[];
  /** Themes read from the note. Replaced when the note is read again. */
  autoThemes?: string[];
  /** Lines the person typed. They stay when themes are read again. */
  userTags?: string[];
  /** Therapy themes the person took off this note. */
  themeHidden?: string[];
  source: EntrySource;
  /** Explicitly saved by request, or an earlier auto-saved chat fragment kept for recall. */
  companionVisibility?: "requested" | "context";
  /** Excerpts of the generated body only. Never count them as manual check-ins. */
  conversationMood?: string;
  discovery?: string;
  slot?: CheckinSlot;
}

export interface SessionNote {
  id: string;
  date: string; // YYYY-MM-DD
  summary: string;
  insights: string;
  homework: string;
  weekKey: string; // YYYY-Www for the week this session relates to
  updatedAt: string;
}

export type BacklogPriority = "high" | "mid" | "low";

/** auto — taken from notes; user — written by hand and kept beside the generated list. */
export type BacklogOrigin = "auto" | "user";

export interface BacklogItem {
  id: string;
  text: string;
  priority: BacklogPriority;
  done: boolean;
  origin?: BacklogOrigin;
}

/** rules — old generated list; model — the same list tightened by a model; user — lines the person wrote or kept. */
export type BacklogSource = "rules" | "model" | "user";

export type SessionThemeStatus = "active" | "discussed" | "archived";

export interface ThemeQuote {
  entryId: string;
  text: string;
  date: string;
  intensity: number;
}

/** Links from the same classification share a timestamp and sync as a set. */
export interface ThemeLink {
  entryId: string;
  themeId: string;
  confidence: number;
  judgedAt?: string;
}

/**
 * A therapy topic at pattern level. Notes never sit in the backlog themselves;
 * the backlog is the list of these themes.
 */
export interface SessionTheme {
  review?: import("./theme-review").ReviewEvent[];
  /** Previously consolidated topics. Older snapshots can still refer to these IDs. */
  mergedIds?: string[];
  outcome?: string;
  list?: "therapy" | "personal";
  observation?: "familiar" | "hidden";
  id: string;
  userId: string;
  title: string;
  status: SessionThemeStatus;
  count: number;
  firstSeen: string;
  lastSeen: string;
  peakIntensity: number;
  peakFeeling?: Feeling;
  reopened: boolean;
  dismissed: boolean;
  /** The user removed the topic with ×. Resolved topics have no dismissal timestamp. */
  dismissedAt?: string;
  /** When the circle was checked. Absent on older rows; those use updatedAt. */
  discussedAt?: string;
  confidence: number;
  /** One line for the judge. Built from the title. */
  summary: string;
  quotes: ThemeQuote[];
  /** Added by hand from the existing field. The judge does not recreate it. */
  manual?: boolean;
  updatedAt: string;
}

export interface WeekPrep {
  clearedSummaryAt?: string;
  reviewSummary?: {stamp:string;text:string};
  weekKey: string;
  talkNotes: string;
  updatedAt: string;
  briefText?: string;
  briefStamp?: string;
  /** The one model paragraph in the brief. The rest is a template. */
  patternText?: string;
  patternStamp?: string;
  backlog?: BacklogItem[];
  backlogStamp?: string;
  backlogSource?: BacklogSource;
  /** Generated lines the person removed. They stay out when the list rebuilds. */
  backlogHidden?: string[];
  themeStamp?: string;
  themeSource?: "model" | "rules";
}

/** 0 = Monday … 6 = Sunday */
export interface SessionSlot {
  weekday: number;
  time: string;
}

/** 0 = Monday … 6 = Sunday. Weekly rhythm keeps one time on each chosen day. */
export interface SessionPlan {
  mode: "once" | "weekly";
  date: string;
  time: string; // HH:mm of the one-off, or the first weekly day
  weekday: number;
  /** Weekly days. Empty on older plans, which still use weekday + time. */
  slots?: SessionSlot[];
  updatedAt: string;
}

export interface NotifyPrefs {
  moodPolls: boolean;
  eveningNudge: boolean;
  moodFrequency?: "three" | "evening";
  serviceReminders?: boolean;
  updatedAt: string;
}

export interface TherapyStore {
  introductions?: import("./intro-record").IntroRecord[];
  profile?: { name?: string; therapy: boolean; updatedAt: string };
  version: 2;
  entries: JournalEntry[];
  sessions: SessionNote[];
  weekPreps: WeekPrep[];
  sessionPlan: SessionPlan | null;
  notify: NotifyPrefs;
  themes: SessionTheme[];
  themeLinks: ThemeLink[];
  /** `${entryId}:${updatedAt}` already given to the judge, including “not a theme”. */
  judgeSettled: string[];
  /** Ids the person deleted. A later sync must not copy those notes back. */
  droppedEntryIds?: string[];
  /** Theme and review IDs erased with an exchange; old clients may still carry them. */
  forgottenTopicItems?: string[];
  /** Ids the person deleted. A later sync must not copy those sessions back. */
  droppedSessionIds?: string[];
}

export const STORAGE_KEY = "therapy-helper:v1";

export const DEFAULT_TIME_ZONE = "Europe/Moscow";

export function emptyNotify(): NotifyPrefs {
  return { moodPolls: true, eveningNudge: true, updatedAt: "" };
}

export function emptyStore(): TherapyStore {
  return {
    version: 2,
    entries: [],
    sessions: [],
    weekPreps: [],
    sessionPlan: null,
    notify: emptyNotify(),
    themes: [],
    themeLinks: [],
    judgeSettled: [],
  };
}
