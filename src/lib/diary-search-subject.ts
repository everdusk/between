import { asksAboutAssignment, namedAssignmentNumber } from "./companion-assignment-recall";
import { namedEventOrdinal } from "./companion-event-status";
import { diaryTerms } from "./diary-search-terms";

const relationshipRoles = [
  "мама мать", "папа отец", "сестра", "брат", "муж супруг", "жена супруга",
  "подруга", "друг", "коллега", "начальник руководитель",
].map(role => diaryTerms(role));

export function conflictsWithDiarySubject(query: string, source: string) {
  const assignment = namedAssignmentNumber(query);
  const earlierAssignment = namedAssignmentNumber(source);
  if (assignment !== undefined && earlierAssignment !== undefined && assignment !== earlierAssignment) return true;
  if (!asksAboutAssignment(query) && !asksAboutAssignment(source)) {
    const ordinal = namedEventOrdinal(query);
    const earlierOrdinal = namedEventOrdinal(source);
    if (ordinal && earlierOrdinal && ordinal !== earlierOrdinal) return true;
  }
  const rolesIn = (text: string) => {
    const terms = diaryTerms(text);
    return relationshipRoles.filter(role => [...role].some(word => terms.has(word)));
  };
  const roles = rolesIn(query);
  if (!roles.length) return false;
  const earlierRoles = rolesIn(source);
  return earlierRoles.length > 0 && !roles.some(role => earlierRoles.includes(role));
}
