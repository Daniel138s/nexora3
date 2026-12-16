import { normalizeDialogueText } from "./dialogue-intelligence.js";

export function normalizeMemoryContent(value: string) {
  return value.replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/[\u200c\s]+/g, " ").trim().replace(/[.!؟?]+$/u, "");
}

export function looksSensitive(value: string): boolean {
  return /password|passphrase|api[ _-]?key|private[ _-]?key|(?:access|refresh)[ _-]?token|secret|\botp\b|\bbearer\s+\S+|\bsk-[a-z0-9_-]{12,}|(?:^|[^\p{L}])رمز|گذرواژه|پسورد|کلید\s*(?:خصوصی|دسترسی|api)|توکن|کد\s*(?:ت[أا]یید|ورود|یکبار مصرف)/iu.test(normalizeDialogueText(value));
}

/** Only explicit commands, not questions, negation or a mention of the word “remember”. */
export function explicitFact(message: string): string | null {
  const text = message.replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/[\u200c\s]+/gu, " ").trim();
  if (/[؟?]/u.test(text) || /^(?:please\s+)?remember\s+(?:when|what|where|whether|how|why|who)\b/iu.test(text)) return null;
  const match = text.match(/^(?:(?:لطفاً?|لطفا|please)[،,]?\s+)?(?:(?:اینو\s+)?(?:یادت\s*(?:بماند|باشه|بمونه)|به\s*خاطر\s*(?:بسپار|بسپر)|ذخیره\s*کن|یادداشت\s*کن)(?:\s+که)?|remember(?:\s+that)?|save\s+this)(?:\s*[:،,\-]\s*|\s+)(.+)$/iu);
  const fact = match?.[1]?.trim();
  return fact && fact.length >= 3 && !/(?:ذخیره نکن|یادت نمونه|not to save|do not save|don't save|don't remember)/iu.test(fact) ? fact : null;
}

export function recallKind(input: string) {
  const text = normalizeDialogueText(input).replace(/[؟?!.,،]+$/u, "").trim();
  if (/^(?:اول (?:این )?(?:چت|گفتگو|گفت و گو) چی گفتم|اولین پیامم چی بود|what was my first message|what did i say first)$/u.test(text)) return "first";
  if (/(?:قبلا چی (?:گفتم|گفته بودم)|قبلا (?:درباره|راجع به)|(?:چی|چیا|چه چیزی) (?:بهت )?گفته بودم|یادته (?:بهت )?گفتم|(?:درباره|راجع به) .{1,80} چی (?:گفتم|گفته بودم|گفتیم)|what did i (?:tell you|say|mention)|what were we talking about|what did we discuss)/u.test(text)) return "thread";
  if (/^(?:(?:می دونی|میدونی|یادته|یادت هست|یادت میاد) )?(?:اسمم چیه|اسم من چیه|اسم من چی بود|اسمم چی بود|من کی ام|من کیم|what(?:'s| is) my name|do you (?:know|remember) my name|who am i)$/u.test(text)) return "name";
  if (/^(?:(?:خب|بگو) )?(?:(?:چی|چیا|چه چیزایی|چه چیزهایی|چه چیزی) (?:از من|ازم|درباره من|در مورد من) (?:می ?دونی|می ?دانی|یادت(?:ه| هست| مونده| میاد))|(?:از من|ازم|درباره من) (?:چی|چیا|چه چیزایی) (?:می ?دونی|یادت(?:ه| هست| مونده| میاد))|what do you (?:know|remember) about me|(?:show|list) my (?:saved )?memories)$/u.test(text)) return "overview";
  if (/^(?:ترجیحاتم چیه|ترجیحات من چیه|چی دوست دارم|چه سبکی دوست دارم|what (?:are my preferences|do i like))$/u.test(text)) return "preferences";
  return null;
}

export function personalizedQuery(text: string) {
  return /(?:با توجه به (?:شناخت|شرایط|علایق|ترجیحات)|به نظرت (?:برای من|برام)|برای من (?:بهتره|مناسبه)|طبق سلیقه|مثل همیشه|based on (?:what you know|my preferences)|would you recommend for me|my usual style)/u.test(normalizeDialogueText(text));
}

const noise = new Set("the and for that with this from have will your what about did tell you was said previously remember me my do is to من به از که را در با برای این آن می کنم هستم درباره مورد قبلا چی چیه چه بهت گفتم گفته بودم بود یادته یادت هست منم رو یه هم تو لطفا کن".split(" "));
export function keywords(text: string) {
  return new Set(normalizeDialogueText(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !noise.has(word)));
}

export function relevance(query: Set<string>, content: string): number {
  let score = 0;
  for (const word of keywords(content)) if (query.has(word)) score++;
  return score;
}

export function namesUser(content: string) {
  return /(?:^|\s)(?:اسمم|نامم|اسم من|نام من|منو .{1,45} صدا|my name is|call me|i am called)(?:\s|[:،])/u.test(normalizeDialogueText(content));
}
