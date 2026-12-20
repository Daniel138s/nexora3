const PENDING_OR_APPROVAL_CLAIM = /(?:\b(?:ready|prepared|waiting)\s+for\s+(?:your\s+)?approval\b|\bpending\s+(?:action|approval)\b|\baction review\b|\bselect\s+(?:approve|approve\s*&\s*apply)\b|آماده.{0,24}(?:تأیید|تایید)|منتظر.{0,24}(?:تأیید|تایید)|(?:مرکز بررسی تغییرات|بخش action review))/iu;
const NEGATED_PENDING_OR_APPROVAL = /(?:\bnot\s+(?:ready|pending)\b|\bnothing\s+(?:is\s+)?(?:pending|waiting for approval)\b|هیچ.{0,24}(?:آماده|منتظر|در انتظار)|هنوز.{0,24}(?:آماده|منتظر|ثبت).{0,16}(?:نیست|نشده|نشد))/iu;

/** True only when the assistant affirmatively claims a pending/approval action exists. */
export function claimsPendingAction(text: string): boolean {
  return PENDING_OR_APPROVAL_CLAIM.test(text) && !NEGATED_PENDING_OR_APPROVAL.test(text);
}
