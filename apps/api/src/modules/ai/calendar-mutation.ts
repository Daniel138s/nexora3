import { addDays, localDate } from "../../common/utils/time.js";
import { normalizeDialogueText } from "./dialogue-intelligence.js";

export type CalendarTargetDay = "today" | "tomorrow" | "day_after_tomorrow";

function formatIsoDate(value: { year: number; month: number; day: number }): string {
  return `${value.year}-${String(value.month).padStart(2, "0")}-${String(value.day).padStart(2, "0")}`;
}

function dateReferences(value: string) {
  return {
    explicit: [...value.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/gu)].at(-1),
    relative: [...value.matchAll(/(\bday after tomorrow\b|\btomorrow\b|\btoday\b|پس\s*فردا|فردا|امروز)/giu)].at(-1),
  };
}

const CONTEXT_MOVE_COMMAND = /(?:\b(?:move|reschedule|shift|change|update)\b|از\s*(?:توی\s*)?تقویم.{0,45}(?:حذف|پاک|بردار|لغو).{0,35}(?:بذار|بزار|بگذار|منتقل|جابه)|(?:منتقل کن|جابه.?جا کن|ببرش?|تغییر بده|ویرایش کن))/iu;

/**
 * Resolve a relative calendar move date on the server using the user's timezone.
 * Current-turn date wording wins; a short affirmative may reuse the prior move
 * request, but never a date from an unrelated original event-creation request.
 */
export function inferCalendarMutationTargetDate(input: {
  contextText: string;
  lastUserText: string;
  modelTargetDate?: string;
  modelTargetDay?: CalendarTargetDay;
  now: Date;
  timezone: string;
  affirmativeReply: boolean;
}): string | undefined {
  const latestText = normalizeDialogueText(input.lastUserText);
  const context = normalizeDialogueText(input.contextText);
  const latestReferences = dateReferences(latestText);
  const contextReferences = dateReferences(context);
  const contextHasMoveCommand = CONTEXT_MOVE_COMMAND.test(context);
  const useContextReferences = !latestReferences.explicit && !latestReferences.relative
    && !input.modelTargetDate && input.affirmativeReply
    && contextHasMoveCommand && (Boolean(contextReferences.relative) || Boolean(contextReferences.explicit));
  const references = latestReferences.explicit || latestReferences.relative
    ? latestReferences
    : useContextReferences ? contextReferences : { explicit: undefined, relative: undefined };

  const relativeOffset = references.relative
    ? /(?:day after tomorrow|پس\s*فردا)/iu.test(references.relative[1]!) ? 2
      : /(?:tomorrow|فردا)/iu.test(references.relative[1]!) ? 1 : 0
    : undefined;
  const modelDayOffset = input.modelTargetDay === "day_after_tomorrow" ? 2
    : input.modelTargetDay === "tomorrow" ? 1
      : input.modelTargetDay === "today" ? 0 : undefined;
  const selectedDayOffset = relativeOffset ?? modelDayOffset;

  if (references.relative) {
    return formatIsoDate(addDays(localDate(input.now, input.timezone), relativeOffset ?? 0));
  }
  if (references.explicit?.[1]) return references.explicit[1];
  if (input.modelTargetDate) return input.modelTargetDate;
  if (selectedDayOffset !== undefined) return formatIsoDate(addDays(localDate(input.now, input.timezone), selectedDayOffset));
  return undefined;
}
