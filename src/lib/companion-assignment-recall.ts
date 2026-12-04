import { diaryTerms } from "./diary-search-terms";

type Stage = "accepted" | "returned" | "returned_unspecified" | "feedback" | "revised" | "resent" | "not_resent";
type Evidence = { text: string; date?: string; mentionedAt?: string };
type Report = { stage: Stage; witness: string; number?: number; recordedAt?: string; immediately?: boolean };

const assignment = /(?<!\p{L})(?:домаш(?:к|н)\p{L}*|задани\p{L}*)(?!\p{L})/iu;
const otherObject = /(?<!\p{L})(?:проект\p{L}*|бот\p{L}*|приложени\p{L}*|курсов\p{L}*|заявк\p{L}*)(?!\p{L})/iu;
const notAFact = /(?<!\p{L})(?:если|вдруг|боюсь|страшно|надеюсь|не знаю|или нет|могут|может быть|возможно|наверное|собираюсь|надо|хочу|жду)(?!\p{L})/iu;
const returned = /(?<!\p{L})(?<!не\s)(?:вернули|отправили)\s+(?:[\p{L}-]+\s+){0,3}на\s+(?:доработку|переделку)(?!\p{L})/iu;
const returnedWithoutDetail = /(?<!\p{L})(?<!не\s)вернули(?!\p{L})/iu;
const accepted = /(?<!\p{L})(?<!не\s)(?:приняли|одобрили|зачли|апрувнули)(?!\p{L})/iu;
const feedback = /(?<!\p{L})(?<!не\s)(?:дал[аи]?|прислал[аи]?|получил[аи]?|пришл[аио])\s+(?:мне\s+)?(?:обратн\p{L}+\s+связь|оценк\p{L}+|результат\p{L}*|комментари\p{L}+)(?!\p{L})/iu;
const revised = /(?<!\p{L})(?<!не\s)(?:внес(?:ла|ли)?\s+правки|вс[её]\s+исправил[аи]?|правки\s+внес(?:ла|ли|ены)?)(?!\p{L})/iu;
const sentAgain = /(?<!\p{L})(?:(не)\s+)?(?:отправил[аи]?|отправлен[аоы]?|отослал[аи]?)\s+(?:[\p{L}-]+\s+){0,3}(?:повторно|заново|(?:на\s+)?повторн\p{L}*\s+проверку)(?!\p{L})/iu;
const numberWords: Record<string, number> = { первую: 1, первая: 1, первое: 1, вторую: 2, вторая: 2, второе: 2, третью: 3, третья: 3, третье: 3 };
const laterOrdinal = /(?<!\p{L})(первую|первая|первое|вторую|вторая|второе|третью|третья|третье)(?!\p{L})/iu;
const namedNumber = /(?<!\p{L})(первую|первая|первое|вторую|вторая|второе|третью|третья|третье)\s+(?:домаш\p{L}+|задани\p{L}+)(?!\p{L})/iu;

function personalClauses(text: string) {
  return (text.replace(/«[^»]*»|“[^”]*”|"[^"\n]*"/gu, "").match(/[^.!?;\n]+[.!?]?/gu) ?? [])
    .filter(sentence => !sentence.endsWith("?"))
    .flatMap(sentence => sentence.split(/,\s*(?=(?:(?:а|но)\s+)?(?:первую|вторую|третью|первое|второе|третье|домашк\p{L}+|задани\p{L}+)(?!\p{L}))/iu))
    .filter(clause =>
      !/^\s*у (?!меня(?!\p{L})|нас(?!\p{L}))[\p{L}-]+/iu.test(clause) &&
      !/(?<!\p{L})(?:у|[Дд]омашк[а-яё]+|[Зз]адани[а-яё]+)\s+[А-ЯЁ][а-яё]+(?!\p{L})/u.test(clause) &&
      !/(?<!\p{L})(?:(?:ты|вы)\s+(?:написал\p{L}*|сказал\p{L}*|решил\p{L}*|ошиб\p{L}*|придумал\p{L}*)|(?:тво[её]м|вашем)\s+(?:рассказе|ответе))(?!\p{L})/iu.test(clause));
}

export const reportedFirstPersonClauses = (text: string) => personalClauses(text).filter(clause => !notAFact.test(clause));

const assertionClauses = (text: string) => reportedFirstPersonClauses(text).filter(clause => !otherObject.test(clause));

const assignmentWords = diaryTerms("домашка домашнее задание первая вторую третья первый второй третье");
export const asksAboutAssignment = (text: string) => assignment.test(text);

export function scopedAssignmentSources(subject: string, sources: readonly Evidence[]): Evidence[] {
  if (!assignment.test(subject)) return [...sources];
  const qualifiers = [...diaryTerms(subject)].filter(term => !assignmentWords.has(term));
  return sources.flatMap(source => {
    const clauses = personalClauses(source.text);
    const hasAssignment = clauses.some(clause => assignment.test(clause) && !otherObject.test(clause));
    if (!hasAssignment) return [];
    const text = clauses.filter(clause => {
      const terms = diaryTerms(clause);
      return !otherObject.test(clause) && (assignment.test(clause) || laterOrdinal.test(clause)) && qualifiers.every(term => terms.has(term));
    }).map(clause => clause.trim()).join(" ");
    return text ? [{...source, text}] : [];
  });
}

export function namedAssignmentNumber(text: string) {
  const word = namedNumber.exec(text)?.[1]?.toLowerCase();
  return word ? numberWords[word] : undefined;
}

export function assignmentNumbers(text: string) {
  return new Set(readReports({text}).map(report => report.number).filter(Boolean));
}

function readReports(source: Evidence, inherited?: string): Report[] {
  if (!assignment.test(source.text) && !assignment.test(inherited ?? "")) return [];
  const clauses = assertionClauses(source.text);
  const reports: Report[] = [];
  const sharedScope = clauses.find(clause =>
    /^(?:\s*у меня\s+)?(?:было\s+)?(?:две|два|три|несколько|[234])\s+(?:домаш\p{L}+|задани\p{L}+)(?!\p{L})/iu.test(clause.trim()));
  const multipleAssignments = Boolean(sharedScope) || clauses.some(clause => namedNumber.test(clause));
  const taskName = clauses.map(clause => clause.match(assignment)?.[0]).find(Boolean);
  for (const clause of clauses) {
    const word = (namedNumber.exec(clause) ?? (multipleAssignments ? laterOrdinal.exec(clause) : undefined))?.[1]?.toLowerCase();
    const number = word && numberWords[word] || undefined;
    const sent = sentAgain.exec(clause);
    const isReturned = returned.test(clause);
    const returnedUnspecified = !isReturned && returnedWithoutDetail.test(clause);
    const isAccepted = accepted.test(clause) && !/(?<!\p{L})(?:пока не|ещ[её] не|не получилось|не приняли)(?!\p{L})/iu.test(clause);
    // Ordinals and a single explicit task are safe anchors. A detached new subject isn't.
    const anchored = assignment.test(clause) || number !== undefined || Boolean(inherited) ||
      (!multipleAssignments && clauses.length <= 2 && reports.length > 0);
    if (!anchored || ((isReturned || returnedUnspecified) && isAccepted)) continue;
    const sourceInfo = { recordedAt: source.mentionedAt ?? source.date, number,
      witness: [clause, sharedScope, number && !assignment.test(clause) ? taskName : undefined].filter(Boolean).join(" ") };
    if (isAccepted) reports.push({ ...sourceInfo, stage: "accepted", immediately: /(?<!\p{L})(?<!не\s)сразу(?!\p{L})/iu.test(clause) });
    if (isReturned) reports.push({ ...sourceInfo, stage: "returned" });
    if (returnedUnspecified) reports.push({ ...sourceInfo, stage: "returned_unspecified" });
    if (feedback.test(clause)) reports.push({ ...sourceInfo, stage: "feedback" });
    if (revised.test(clause)) reports.push({ ...sourceInfo, stage: "revised" });
    if (sent) reports.push({ ...sourceInfo, stage: sent[1] ? "not_resent" : "resent" });
  }
  return reports;
}

export function assignmentOutcomeWitnesses(text: string, subjectTerms: readonly string[], number?: number, inherited?: string) {
  const qualifiers = subjectTerms.filter(term => !assignmentWords.has(term));
  const anchors = diaryTerms(inherited ?? "");
  return readReports({text}, inherited).filter(report => {
    if (!["accepted", "returned", "returned_unspecified", "feedback"].includes(report.stage) || (number !== undefined && number !== report.number)) return false;
    const evidence = diaryTerms(report.witness);
    const namedTopic = /(?:домаш\p{L}+|задани\p{L}+)\s+по\s+([\p{L}-]+)/iu.exec(report.witness)?.[1];
    return qualifiers.every(term => evidence.has(term) || (!namedTopic && anchors.has(term)));
  }).map(report => report.witness);
}

/** Use this direct reply only when the sources explicitly identify the task and its outcome. */
export function assignmentRecallReply(subject: string, sources: readonly Evidence[]) {
  if (!assignment.test(subject)) return;
  const qualifiers = [...diaryTerms(subject)].filter(term => !assignmentWords.has(term));
  const number = namedAssignmentNumber(subject);
  const batches = sources.slice().sort((a, b) => (b.mentionedAt ?? b.date ?? "").localeCompare(a.mentionedAt ?? a.date ?? ""))
    .map(source => readReports(source).filter(report => {
      const terms = diaryTerms(report.witness);
      return (number === undefined || number === report.number) && qualifiers.every(term => terms.has(term));
    }));
  const reports = batches.flat();
  const clarification = batches.find(batch => batch.some(report => report.stage === "accepted" && report.number) &&
    batch.some(report => (report.stage === "returned" || report.stage === "returned_unspecified") && report.number));
  const statuses = clarification ?? reports;
  const acceptedReport = statuses.find(report => report.stage === "accepted");
  const returnedReport = statuses.find(report => report.stage === "returned" || report.stage === "returned_unspecified");
  if (!acceptedReport && !returnedReport) return;
  const confirmedOrdinals = acceptedReport?.number && returnedReport?.number && acceptedReport.number !== returnedReport.number;
  // With conflicting or unnumbered outcomes, let the evidence-only recall explain which facts are known.
  if (acceptedReport && returnedReport && !confirmedOrdinals) return;
  const homework = /домаш/iu.test(subject);
  const labels = homework ? ["Домашку", "Первую домашку", "Вторую домашку", "Третью домашку"]
    : ["Задание", "Первое задание", "Второе задание", "Третье задание"];
  const response: string[] = [];
  if (acceptedReport) response.push(`${labels[acceptedReport.number ?? 0]} ${acceptedReport.immediately ? "сразу " : ""}приняли.`);
  if (returnedReport) response.push(`${labels[returnedReport.number ?? 0]} вернули${returnedReport.stage === "returned" ? " на доработку" : ""}.`);
  if (returnedReport) {
    const later = reports.filter(report => (!report.number || !returnedReport.number || report.number === returnedReport.number) &&
      (!report.recordedAt || !returnedReport.recordedAt || report.recordedAt >= returnedReport.recordedAt));
    if (later.some(report => report.stage === "resent")) response.push((homework ? "Домашка уже отправлена" : "Задание уже отправлено") + " на повторную проверку.");
    else if (later.some(report => report.stage === "revised")) response.push("Правки уже внесены.");
    else if (returnedReport.stage === "returned") response.push("Уже получилось внести правки?");
  }
  return response.join(" ");
}

function submissionAdvanced(text: string) {
  const sent = sentAgain.exec(text);
  return accepted.test(text) || revised.test(text) || Boolean(sent && !sent[1]);
}

export function continuesAssignmentReturn(before: string, after: string) {
  return assignment.test(before) && assertionClauses(before).some(text => returned.test(text)) &&
    assertionClauses(after).some(text => /^(?:\s*я)?\s*(?:внес(?:ла|ли)?\s+правки|вс[её]\s+исправил[аи]?|отправил[аи]?\s+е[её]|отослал[аи]?\s+е[её])(?!\p{L})/iu.test(text) && submissionAdvanced(text));
}

export function assignmentRevisionQuestion(question: string, outcomes: readonly string[], later: readonly string[], continuations: readonly string[], number?: number) {
  const sourceReports = outcomes.flatMap(text => readReports({text}));
  const numberedReturns = new Set(sourceReports.filter(report => report.stage === "returned").map(report => report.number).filter(Boolean));
  if (!assignment.test(question) || numberedReturns.size > 1 || !outcomes.flatMap(assertionClauses).some(text => returned.test(text))) return;
  const completed = number !== undefined || numberedReturns.size === 1 ? [...outcomes, ...later].flatMap(text => readReports({text})).some(report =>
    (number !== undefined ? report.number === number : !report.number || numberedReturns.has(report.number)) &&
      ["accepted", "revised", "resent"].includes(report.stage)) :
      [...outcomes, ...later].flatMap(assertionClauses).some(submissionAdvanced);
  if (!completed && !continuations.length) return /домаш/iu.test(question)
    ? "Уже получилось внести правки в домашку, которую вернули на доработку?"
    : "Уже получилось внести правки в задание, которое вернули на доработку?";
}
