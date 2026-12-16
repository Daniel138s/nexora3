export type ChatLocale = "fa" | "en";

const PERSIAN_ARABIC_LETTERS = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/gu;
const LATIN_LETTERS = /[A-Za-z]/g;
const ENGLISH_LANGUAGE_CUES = /\b(?:a|an|the|for|to|me|my|please|create|make|add|delete|remove|update|move|reschedule|schedule|task|calendar|tomorrow|today|tonight|can|could|would|what|when|where|how|is|are|do|does|did|yes|no|okay|ok|sure|thanks|thank\s+you|hello|hi|hey|morning|afternoon|evening|am|pm|review|contract|math|study|homework|meeting|report|project|work|write|read|finish|complete|prepare|plan|need|want|this|that|it|i)\b/iu;
const SHORT_ENGLISH_REPLIES = /^(?:hi|hello|hey|yes|no|ok|okay|sure|thanks|thank\s+you|tomorrow|today|tonight|morning|afternoon|evening|am|pm)[.!?]*$/iu;

function detectStrongLocale(text: string): ChatLocale | undefined {
  const normalized = text.trim();
  if (!normalized) return undefined;

  const persianLetters = normalized.match(PERSIAN_ARABIC_LETTERS)?.length ?? 0;
  const latinLetters = normalized.match(LATIN_LETTERS)?.length ?? 0;
  if (persianLetters > 0 && latinLetters === 0) return "fa";
  if (persianLetters === 0 && latinLetters === 0) return undefined;

  if (persianLetters > 0 && latinLetters > 0) {
    if (persianLetters >= Math.max(4, latinLetters * 1.2)) return "fa";
    if (latinLetters >= 8 && latinLetters >= persianLetters * 1.2 && ENGLISH_LANGUAGE_CUES.test(normalized)) return "en";
    return undefined;
  }

  if (SHORT_ENGLISH_REPLIES.test(normalized)) return "en";
  if (latinLetters >= 8 && ENGLISH_LANGUAGE_CUES.test(normalized)) return "en";
  if (latinLetters >= 16 && normalized.split(/\s+/u).length >= 3) return "en";
  if (ENGLISH_LANGUAGE_CUES.test(normalized) && latinLetters >= 5) return "en";
  return undefined;
}

/**
 * Chat follows the language of the current user turn when it is clear. Short
 * answers such as a teammate name or a numeric time inherit the previous
 * assistant turn's language; the saved UI preference is the final fallback.
 */
export function resolveChatLocale(
  latestUserText: string,
  preferredLocale: string,
  previousAssistantText = "",
): ChatLocale {
  return detectStrongLocale(latestUserText)
    ?? detectStrongLocale(previousAssistantText)
    ?? (preferredLocale === "fa" ? "fa" : "en");
}
