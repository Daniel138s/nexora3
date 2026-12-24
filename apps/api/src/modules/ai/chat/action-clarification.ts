export type ActionClarificationField = "title" | "date" | "time" | "entity" | "duration" | "person";

const FIELD_CUES: Record<ActionClarificationField, RegExp> = {
  title: /(?:\b(?:title|name|call it|task name|event name)\b|عنوان|اسم(?:ش)?|موضوع)/iu,
  date: /(?:\b(?:date|day|which day|what day|tomorrow|today)\b|تاریخ|چه روزی|کدام روز|کدوم روز|فردا|پس.?فردا)/iu,
  time: /(?:\b(?:time|hour|start|end|when|time range)\b|ساعت|چه زمانی|چه موقع|بازه|شروع|پایان|از چه ساعتی)/iu,
  entity: /(?:\b(?:which|what)\s+(?:task|event|block|project|goal|item)\b|کدام\s+(?:تسک|وظیفه|کار|رویداد|برنامه|هدف)|کدوم\s+(?:تسک|وظیفه|کار|رویداد|برنامه|هدف))/iu,
  duration: /(?:\b(?:how long|how many (?:days|weeks|months)|duration)\b|چند\s*(?:روز|هفته|ماه)|چه\s*مدت)/iu,
  person: /(?:\b(?:who|which person|assignee)\b|چه\s*کسی|به\s*عهده\s*چه\s*کسی|کدام\s*عضو)/iu,
};

const QUESTION_FORM = /(?:^\s*(?:what\b|which\b|who\b|when\b|where\b|how\b|could you\s+(?:tell|provide|specify)\b|can you\s+(?:tell|provide|specify)\b|please\s+(?:tell|provide|specify)\b|لطفاً|لطفا|چه|کدام|کدوم|برای چه|از چه)|\b(?:tell|provide|specify) me\b|(?:چیست|چیه|چی\s+\S+|چه\s+\S+|کدام\s+\S+|کدوم\s+\S+|را\s+بگو|رو\s+بگو|مشخص\s+کن|بهم\s+بگو|به\s+من\s+بگو))/iu;

/**
 * A model-generated question is a valid action clarification only when it asks
 * for a concrete slot the user can supply. Generic offers such as "shall I do
 * it?" must not suppress the server's required-tool retry for an explicit
 * request.
 */
export function isGroundedActionClarification(
  text: string,
  expectedFields?: readonly ActionClarificationField[],
): boolean {
  const value = text.trim();
  if (!value || !QUESTION_FORM.test(value)) return false;
  const fields = expectedFields ?? (Object.keys(FIELD_CUES) as ActionClarificationField[]);
  return fields.some((field) => FIELD_CUES[field].test(value));
}
