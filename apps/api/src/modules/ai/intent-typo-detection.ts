import { normalizeDialogueText } from "./dialogue-intelligence.js";

type IntentLexicalGroup = "action" | "domain" | "activity";

const INTENT_LEXICON: Record<IntentLexicalGroup, readonly string[]> = {
  action: [
    "create", "created", "creating", "make", "made", "add", "added", "adding", "build", "put", "schedule", "scheduled",
    "reschedule", "organize", "organise", "complete", "completed", "finish", "finished", "inspect", "analyze", "analyse",
    "show", "list", "find", "explain", "cancel", "move", "update", "change", "delete", "remove", "plan", "arrange",
    "assign", "assigned", "allocate", "delegate",
    "بساز", "بسازم", "بسازی", "بذار", "بزار", "بگذار", "ایجاد", "اضافه", "ثبت", "بنداز", "حذف", "پاک", "منتقل",
    "جابجا", "تغییر", "ویرایش", "تکمیل", "انجام", "بچین", "تنظیم", "نمایش", "نشون", "تحلیل", "بررسی", "توضیح",
    "واگذار", "تخصیص", "بسپار",
  ],
  domain: [
    "task", "tasks", "todo", "todos", "calendar", "meeting", "meetings", "event", "events", "appointment", "goal", "goals",
    "project", "projects", "team", "member", "members", "teammate", "assignee", "document", "documents", "routine", "habit", "focus", "تسک",
    "تسک", "وظیفه", "وظایف", "کار", "کارها", "تقویم", "جلسه", "رویداد", "قرار", "هدف", "اهداف", "پروژه", "تیم", "اعضا", "عضو",
    "مستند", "سند", "یادداشت", "روتین", "عادت", "تمرکز", "همکار", "هم تیمی",
  ],
  activity: [
    "study", "studying", "reading", "workout", "exercise", "practice", "learning", "language", "physics", "math", "chemistry",
    "report", "research", "presentation", "assignment", "review", "writing", "breakfast", "lunch", "dinner", "مطالعه", "درس",
    "درس", "زبان", "فیزیک", "ریاضی", "شیمی", "گزارش", "مقاله", "ارائه", "تمرین", "ورزش", "استراحت", "ناهار", "صبحانه", "شام",
    "خواب", "کتابخوانی",
  ],
};

const NORMALIZED_INTENT_LEXICON = Object.fromEntries(
  (Object.entries(INTENT_LEXICON) as [IntentLexicalGroup, readonly string[]][])
    .map(([group, terms]) => [group, terms.map((term) => normalizeDialogueText(term))]),
) as Record<IntentLexicalGroup, string[]>;
const ALL_NORMALIZED_INTENT_TERMS = new Set(Object.values(NORMALIZED_INTENT_LEXICON).flat());

/**
 * Bounded Damerau-Levenshtein distance. Unlike plain edit distance this also
 * catches adjacent-key transpositions such as "cretae" for "create".
 */
function isWithinIntentEditDistance(left: string, right: string): boolean {
  const a = Array.from(left);
  const b = Array.from(right);
  const maximum = Math.max(a.length, b.length) >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > maximum || Math.min(a.length, b.length) < 4) return false;

  const distance = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) distance[i]![0] = i;
  for (let j = 0; j <= b.length; j += 1) distance[0]![j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(
        distance[i - 1]![j]! + 1,
        distance[i]![j - 1]! + 1,
        distance[i - 1]![j - 1]! + substitutionCost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, distance[i - 2]![j - 2]! + 1);
      }
      distance[i]![j] = value;
    }
  }

  return distance[a.length]![b.length]! <= maximum;
}

function intentTokenForms(token: string): string[] {
  const forms = new Set([token]);
  const collapsedRepeats = token.replace(/(.)\1+/gu, "$1");
  if (collapsedRepeats !== token) forms.add(collapsedRepeats);
  const suffixes = ["های", "ها", "شان", "شون", "مان", "تون", "ترین", "تر", "ام", "ات", "اش", "ش", "م", "ی", "s", "es"];
  for (const suffix of suffixes) {
    if (token.length - suffix.length >= 4 && token.endsWith(suffix)) {
      forms.add(token.slice(0, -suffix.length));
    }
  }
  return [...forms];
}

/**
 * Accept a corrected title only when its token structure is unchanged and
 * every changed token is a small typo of a known NEXORA intent/activity word.
 * This deliberately prevents the model from replacing a user's proper name,
 * arbitrary title, or number with a different value while claiming it is a
 * spelling correction.
 */
export function isConservativeSpellingCorrection(value: string, evidence: string): boolean {
  const normalizeTokens = (input: string) => normalizeDialogueText(input)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  const valueTokens = normalizeTokens(value);
  const evidenceTokens = normalizeTokens(evidence);
  if (!valueTokens.length || valueTokens.length !== evidenceTokens.length) return false;

  return valueTokens.every((valueToken, index) => {
    const evidenceToken = evidenceTokens[index]!;
    if (valueToken === evidenceToken) return true;
    if (/^\d+$/u.test(valueToken) || /^\d+$/u.test(evidenceToken)) return false;
    if (!ALL_NORMALIZED_INTENT_TERMS.has(valueToken) && !ALL_NORMALIZED_INTENT_TERMS.has(evidenceToken)) return false;
    return isWithinIntentEditDistance(valueToken, evidenceToken);
  });
}

function collectIntentLexicalGroups(text: string): { exact: Set<IntentLexicalGroup>; near: Set<IntentLexicalGroup> } {
  const tokens = normalizeDialogueText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3 && token.length <= 24);
  const exact = new Set<IntentLexicalGroup>();
  const near = new Set<IntentLexicalGroup>();

  for (const group of ["action", "domain", "activity"] as const) {
    const terms = NORMALIZED_INTENT_LEXICON[group];
    for (const token of tokens) {
      const forms = intentTokenForms(token);
      const repeatedLetterCorrection = token.replace(/(.)\1+/gu, "$1");
      if (repeatedLetterCorrection !== token && terms.includes(repeatedLetterCorrection)) near.add(group);
      if (forms.some((form) => terms.includes(form))) {
        exact.add(group);
        continue;
      }
      if (forms.some((form) => terms.some((term) => form !== term && isWithinIntentEditDistance(form, term)))) {
        near.add(group);
      }
    }
  }

  return { exact, near };
}

/**
 * Detect a likely typo only when it is anchored by another intent signal.
 * Examples: "مطاله" next to an explicit "بزار", or "cretae a taks" where
 * both the action and domain words are misspelled. A lone similar word in
 * ordinary conversation does not trigger an extra model call.
 *
 * The result is only a reason to invoke model-assisted interpretation. It is
 * never a classification, a permission, or authorization to mutate data.
 */
export function hasNearMissIntentCue(text: string): boolean {
  const { exact, near } = collectIntentLexicalGroups(text);
  const hasTemporalAnchor = /(?:\b20\d{2}-\d{2}-\d{2}\b|\b(?:today|tomorrow|tonight|next week|next month)\b|امروز|فردا|پس\s*فردا|امشب|این\s*هفته|هفته\s*بعد|ساعت\s*[0-9۰-۹٠-٩])/iu.test(normalizeDialogueText(text));
  const hasExactAction = exact.has("action");
  const hasExactDomainOrActivity = exact.has("domain") || exact.has("activity");
  const hasNearAction = near.has("action");
  const hasNearDomainOrActivity = near.has("domain") || near.has("activity");

  return (hasNearAction && (hasExactDomainOrActivity || hasNearDomainOrActivity))
    || (hasNearDomainOrActivity && (hasExactAction || hasNearAction || hasTemporalAnchor));
}
