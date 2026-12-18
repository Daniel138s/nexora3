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
  // Polite request questions are consent to save, unlike actual recall questions
  // such as "Do you remember when...?". Strip only these explicit request forms.
  const requestPrefix = /^(?:(?:please\s+)?(?:can|could|would)\s+you(?:\s+please)?|(?:میشه|می شه|می شود|میتونی|می تونی|میتونید|می تونید)(?:\s+لطفا)?)[،,]?\s+/iu;
  const request = requestPrefix.test(text);
  if ((/[؟?]/u.test(text) && !request) || /^(?:please\s+)?remember\s+(?:when|what|where|whether|how|why|who)\b/iu.test(text)) return null;
  const commandText = text.replace(requestPrefix, "");
  // "Could you remember when we met?" is a recall question, not consent to
  // persist the words after "remember" as a fact. Keep explicit save commands
  // separate from interrogative complements in both languages.
  if (/^(?:remember|یادت\s*(?:ه|هست|میاد|میاد که|هست که))\s+(?:when|what|where|whether|how|why|who)(?:\b|\s|$)|^(?:remember|یادت\s*(?:ه|هست|میاد|میاد که|هست که))\s+(?:کی|چه|کجا|چطور|چرا)(?:\s|$)/iu.test(commandText)) return null;
  const match = commandText.match(/^(?:(?:لطفاً?|لطفا|please)[،,]?\s+)?(?:(?:اینو\s+)?(?:یادت\s*(?:بماند|باشه|بمونه)|به\s*خاطر\s*(?:بسپار|بسپر)|ذخیره\s*کن|یادداشت\s*کن)(?:\s+که)?|remember(?:\s+that)?|save\s+this)(?:\s*[:،,\-]\s*|\s+)(.+)$/iu);
  const fact = match?.[1]?.trim()?.replace(/[؟?]+$/u, "");
  return fact && fact.length >= 3 && !/(?:ذخیره نکن|یادت نمونه|not to save|do not save|don't save|don't remember)/iu.test(fact) ? fact : null;
}

export function recallKind(input: string) {
  const text = normalizeDialogueText(input).replace(/[؟?!.,،]+$/u, "").trim();
  if (/(?:\bwhat was (?:the )?(?:topic|subject) of (?:my )?(?:previous|last|prior) (?:chat|conversation)\b|\bwhat was (?:the )?(?:previous|last|prior) (?:chat|conversation) about\b|\bwhat did we talk about last time\b|(?:موضوع|عنوان).{0,12}(?:چت|گفتگو|گفت و گو|مکالمه).{0,12}(?:قبلی|پیشین|قبل).{0,12}(?:چی|چه)(?:\s*بوده|\s*بود)?|(?:چت|گفتگو|گفت و گو|مکالمه).{0,12}(?:قبلی|پیشین|قبل).{0,20}(?:موضوع|راجع به چی|درباره چی).{0,10}(?:بود|بوده))/u.test(text)) return "previous_conversation";
  if (/^(?:اول (?:این )?(?:چت|گفتگو|گفت و گو) چی گفتم|اولین پیامم چی بود|what was my first message|what did i say first)$/u.test(text)) return "first";
  if (/^(?:what did we decide|what was our decision|why did we decide|درباره چی تصمیم گرفتیم|تصمیممون چی بود|چرا تصمیم گرفتیم|دلیل تصمیممون چی بود)$/u.test(text)) return "decisions";
  if (/^(?:what happened (?:yesterday|last week|recently)|what did i do (?:yesterday|last week)|دیروز چه اتفاقی افتاد|هفته پیش چه اتفاقی افتاد|دیروز چه کار کردم|هفته پیش چه کار کردم)$/u.test(text)) return "episodes";
  if (/^(?:what are my habits|what patterns do you notice about me|what is my usual work pattern|الگوی رفتارم چیه|عادت های من چیه|معمولا چه الگویی دارم)$/u.test(text)) return "behavioral";
  if (/^(?:what did i save about (?:my )?(?:project|task|workspace).{1,60}|چی درباره (?:پروژه|تسک|وظیفه).{1,60} ذخیره کردم)$/u.test(text)) return "workspace";
  if (/(?:قبلا چی (?:گفتم|گفته بودم)|قبلا (?:درباره|راجع به)|(?:چی|چیا|چه چیزی) (?:بهت )?گفته بودم|یادته (?:بهت )?گفتم|(?:درباره|راجع به) .{1,80} چی (?:گفتم|گفته بودم|گفتیم)|what did i (?:tell you|say|mention)|what were we talking about|what did we discuss)/u.test(text)) return "thread";
  if (/^(?:(?:می دونی|میدونی|یادته|یادت هست|یادت میاد) )?(?:اسمم چیه|اسم من چیه|اسم من چی بود|اسمم چی بود|من کی ام|من کیم|اسم من رو یادت میاد|اسمم رو یادت میاد|اسممو یادت میاد|what(?:'s| is) my name|do you (?:know|remember) my name|who am i|what do people call me|do you remember what my name is)$/u.test(text)) return "name";
  if (/^(?:(?:خب|بگو) )?(?:(?:چی|چیا|چه چیزایی|چه چیزهایی|چه چیزی) (?:از من|ازم|درباره من|در مورد من) (?:می ?دونی|می ?دانی|یادت(?:ه| هست| مونده| میاد))|(?:از من|ازم|درباره من) (?:چی|چیا|چه چیزایی) (?:می ?دونی|یادت(?:ه| هست| مونده| میاد))|what do you (?:know|remember) about me|(?:show|list) my (?:saved )?memories)$/u.test(text)) return "overview";
  if (/^(?:ترجیحاتم چیه|ترجیحات من چیه|سلیقه م چیه|سلیقه من چیه|علاقه هام چیه|چی دوست دارم|چه چیزی رو دوست دارم|من چه .{1,35} دوست دارم|چه سبکی دوست دارم|what (?:are my preferences|do i like)|what (?:kind of )?.{1,35} do i like|what is my favorite .{1,35}|what are my favorite .{1,35})$/u.test(text)) return "preferences";
  return null;
}

export function personalizedQuery(text: string) {
  return /(?:با توجه به (?:شناخت|شرایط|علایق|ترجیحات)|به نظرت (?:برای من|برام)|برای من (?:بهتره|مناسبه)|طبق سلیقه|مثل همیشه|چه جور (?:فضا|محیط).{0,25}(?:بهم|به من).{0,10}(?:می سازه|مناسبه|خوبه)|(?:کدوم|چه) (?:فضا|محیط).{0,25}(?:بهم|به من).{0,10}(?:می سازه|مناسبه)|(?:فضا|محیط|جو).{0,25}(?:من|برام|برای من)|(?:چه جور|کدوم) (?:فضا|محیط)|(?:کی و کجا|چه زمانی و کجا).{0,25}(?:تمرکز|کار عمیق)|when and where.{0,20}(?:focus|concentrate) best|based on (?:what you know|my preferences)|would you recommend for me|my usual style|what kind of (?:setting|environment|space).{0,25}(?:works? for me|suits me)|what (?:setting|environment|space) suits me)/u.test(normalizeDialogueText(text));
}

const noise = new Set("the and for that with this from have will your what about did tell you was said previously remember me my do is to من به از که را در با برای این آن می کنم هستم درباره مورد قبلا چی چیه چه بهت گفتم گفته بودم بود یادته یادت هست منم رو یه هم تو لطفا کن".split(" "));
const lexicalGroups: Array<{ key: string; aliases: string[] }> = [
  { key: "concept:setting", aliases: ["setting", "environment", "atmosphere", "space", "workspace", "surroundings", "conditions", "where", "location", "کجا", "مکان", "فضا", "فضای", "محیط", "محیطی", "جو", "شرایط", "فضایی", "محیط کاری"] },
  { key: "concept:setting", aliases: ["quiet", "calm", "peaceful", "silent", "uninterrupted", "serene", "آرام", "خلوت", "بی سروصدا", "بدون جلسه", "بی جلسه"] },
  { key: "concept:time", aliases: ["when", "time", "timing", "morning", "mornings", "early", "dawn", "evening", "night", "late", "کی", "چه زمانی", "چه وقت", "صبح", "صبح ها", "بامداد", "سحر", "عصر", "شب", "شب ها"] },
  { key: "concept:focus", aliases: ["focus", "focused", "concentrate", "concentrating", "concentration", "تمرکز", "متمرکز", "تمرکز بهتر", "تمرکز بهتری"] },
  { key: "concept:response", aliases: ["response", "answer", "answers", "explanation", "explanations", "instruction", "instructions", "style", "پاسخ", "جواب", "جواب ها", "توضیح", "توضیحات", "سبک", "توضیح ها"] },
  { key: "concept:brevity", aliases: ["brief", "briefly", "concise", "succinct", "short", "مختصر", "موجز", "کوتاه", "خلاصه"] },
  { key: "concept:study", aliases: ["study", "studying", "learn", "learning", "student", "biology", "course", "class", "lesson", "subject", "درس", "درسی", "رشته", "دانشجو", "دانشجوی", "زیست", "زیست شناسی", "خوانم", "خونم", "خواندن", "می خوانم"] },
  { key: "concept:goal", aliases: ["goal", "aim", "objective", "target", "plan", "want", "intend", "هدف", "هدفم", "قصد", "می خواهم", "برنامه", "تابستان", "تابستون", "summer", "خواهم"] },
  { key: "concept:decision", aliases: ["decision", "decide", "decided", "choose", "chose", "selected", "agreed", "reason", "rationale", "دلیل", "تصمیم", "تصمیم گرفتیم", "انتخاب", "توافق"] },
  { key: "concept:episode", aliases: ["event", "happened", "experience", "attended", "met", "completed", "finished", "yesterday", "recently", "رویداد", "اتفاق", "پیش آمد", "دیروز", "هفته پیش", "انجام دادم", "تمام کردم"] },
  { key: "concept:food", aliases: ["food", "cuisine", "meal", "dish", "diet", "vegetarian", "vegan", "غذا", "خوراک", "غذای", "رژیم", "گیاهخوار"] },
  { key: "concept:music", aliases: ["music", "song", "songs", "genre", "artist", "موسیقی", "آهنگ", "سبک موسیقی", "خواننده"] },
  { key: "concept:season", aliases: ["summer", "تابستان", "تابستون"] },
];
const lexicalAliases = new Map<string, string>();
for (const group of lexicalGroups) for (const alias of group.aliases) lexicalAliases.set(alias, group.key);
function stemToken(word: string): string[] {
  const stems = new Set([word]);
  if (/^[a-z]+$/u.test(word)) {
    if (word.endsWith("ies") && word.length > 5) stems.add(`${word.slice(0, -3)}y`);
    if (word.endsWith("ing") && word.length > 6) stems.add(word.slice(0, -3));
    if (word.endsWith("ed") && word.length > 5) stems.add(word.slice(0, -2));
    if (word.endsWith("s") && word.length > 4) stems.add(word.slice(0, -1));
  } else if (word.length > 4) {
    for (const suffix of ["هایی", "های", "ها", "ی", "م", "ت", "ش"]) {
      if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
        stems.add(word.slice(0, -suffix.length));
        break;
      }
    }
  }
  return [...stems];
}
export function keywords(text: string) {
  const words = normalizeDialogueText(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !noise.has(word));
  const result = new Set<string>();
  for (const word of words) {
    for (const form of stemToken(word)) {
      if (form.length > 1 && !noise.has(form)) result.add(form);
      const semantic = lexicalAliases.get(form);
      if (semantic) result.add(semantic);
    }
  }
  if (/(?:prefer|like|ترجیح|دوست دارم|می پسندم)/u.test(normalizeDialogueText(text))) result.add("concept:preference");
  return result;
}

export function relevance(query: Set<string>, content: string): number {
  let score = 0;
  for (const word of keywords(content)) if (query.has(word)) score++;
  return score;
}

/** Sparse offline multilingual concept vectors: dictionary concepts bridge paraphrases and languages. */
export function semanticVector(text: string): Map<string, number> {
  const vector = new Map<string, number>();
  for (const token of keywords(text)) vector.set(token, token.startsWith("concept:") ? 2 : 1);
  return vector;
}

export function semanticSimilarity(left: string, right: string): number {
  const a = semanticVector(left);
  const b = semanticVector(right);
  if (!a.size || !b.size) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [key, weight] of a) {
    normA += weight * weight;
    const other = b.get(key);
    if (other !== undefined) dot += weight * other;
  }
  for (const weight of b.values()) normB += weight * weight;
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

export function namesUser(content: string) {
  return /(?:^|\s)(?:اسمم|نامم|اسم من|نام من|منو .{1,45} صدا|my name is|call me|i am called)(?:\s|[:،])/u.test(normalizeDialogueText(content));
}
