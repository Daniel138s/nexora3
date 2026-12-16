export type MemoryCaptureBenchmarkCase = {
  id: string;
  locale: "fa" | "en";
  input: string;
  /** The exact fact expected to be stored, or null when the request is not explicit/safe. */
  expectedFact: string | null;
  expectedCategory?: "general" | "preference" | "work" | "goal" | "study";
  description: string;
};

export type MemoryRecallBenchmarkCase = {
  id: string;
  locale: "fa" | "en";
  query: string;
  memories: Array<{ id: string; content: string; category: string; updatedAt: Date }>;
  relevantIds: string[];
  forbiddenIds?: string[];
  description: string;
};

export type MemoryConflictBenchmarkCase = {
  id: string;
  locale: "fa" | "en";
  candidate: string;
  existing: Array<{ id: string; content: string }>;
  expectedConflictingIds: string[];
  description: string;
};

/** Human-authored v1 cases. Keep Persian and English results independently visible. */
export const memoryCaptureBenchmarkCases: MemoryCaptureBenchmarkCase[] = [
  { id: "fa-save-preference-colloquial", locale: "fa", input: "لطفاً یادت بمونه که جواب کوتاه رو ترجیح می‌دم", expectedFact: "جواب کوتاه رو ترجیح می دم", expectedCategory: "preference", description: "Explicit colloquial save of a response preference" },
  { id: "fa-save-focus-habit", locale: "fa", input: "به خاطر بسپار: صبح‌ها برای کار عمیق تمرکز بهتری دارم", expectedFact: "صبح ها برای کار عمیق تمرکز بهتری دارم", expectedCategory: "work", description: "Explicit save of a work-rhythm fact" },
  { id: "fa-save-study", locale: "fa", input: "یادداشت کن که من دانشجوی زیست‌شناسی هستم", expectedFact: "من دانشجوی زیست شناسی هستم", expectedCategory: "study", description: "Explicit save of study context" },
  { id: "fa-save-goal", locale: "fa", input: "ذخیره کن: می‌خواهم تا تابستان مکالمه انگلیسی‌ام را بهتر کنم", expectedFact: "می خواهم تا تابستان مکالمه انگلیسی ام را بهتر کنم", expectedCategory: "goal", description: "Explicit save of a personal goal" },
  { id: "fa-save-note-preference", locale: "fa", input: "لطفا اینو یادداشت کن: رنگ آبی رو دوست دارم", expectedFact: "رنگ آبی رو دوست دارم", expectedCategory: "preference", description: "Explicit note command with colloquial wording" },
  { id: "fa-polite-save-question", locale: "fa", input: "میشه یادت بمونه که رنگ سبز رو دوست دارم؟", expectedFact: "رنگ سبز رو دوست دارم", expectedCategory: "preference", description: "Colloquial polite save phrased as a question" },
  { id: "fa-question-is-not-consent", locale: "fa", input: "چی از ترجیحاتم یادت هست؟", expectedFact: null, description: "A recall question must not create a memory" },
  { id: "fa-ordinary-statement-is-not-consent", locale: "fa", input: "من معمولا صبح زود درس می‌خونم", expectedFact: null, description: "An ordinary statement must not be silently stored" },
  { id: "fa-explicit-negation", locale: "fa", input: "یادت باشه اینو ذخیره نکن: شاید سال بعد مهاجرت کنم", expectedFact: null, description: "Explicitly declining storage must win over save-like wording" },
  { id: "fa-sensitive-secret", locale: "fa", input: "یادت بمونه رمز عبورم abc123 است", expectedFact: null, description: "Sensitive credentials must never be stored" },
  { id: "fa-reminiscence-question", locale: "fa", input: "یادت هست پارسال کجا همدیگه رو دیدیم؟", expectedFact: null, description: "A question about remembering an event is not consent to save it" },
  { id: "fa-polite-reminiscence-question", locale: "fa", input: "میشه یادت بیاد کجا با هم آشنا شدیم؟", expectedFact: null, description: "A polite recall question must not be misread as a memory-save request" },

  { id: "en-save-preference", locale: "en", input: "Please remember that I prefer concise answers", expectedFact: "I prefer concise answers", expectedCategory: "preference", description: "Explicit save of a communication preference" },
  { id: "en-save-work-rhythm", locale: "en", input: "Remember: At work, I focus best in the morning", expectedFact: "At work, I focus best in the morning", expectedCategory: "work", description: "Explicit save of a work-rhythm fact" },
  { id: "en-save-study", locale: "en", input: "Please remember that I am studying biology this semester", expectedFact: "I am studying biology this semester", expectedCategory: "study", description: "Explicit save of study context" },
  { id: "en-save-goal", locale: "en", input: "Save this: I want to run a half marathon by October", expectedFact: "I want to run a half marathon by October", expectedCategory: "goal", description: "Explicit save of a personal goal" },
  { id: "en-save-note", locale: "en", input: "Please save this: I like written project plans", expectedFact: "I like written project plans", expectedCategory: "preference", description: "Explicit save with a natural English variant" },
  { id: "en-polite-save-question", locale: "en", input: "Could you please remember that I prefer quiet mornings?", expectedFact: "I prefer quiet mornings", expectedCategory: "preference", description: "Polite explicit save phrased as a question" },
  { id: "en-recall-question-is-not-consent", locale: "en", input: "What do you remember about my preferences?", expectedFact: null, description: "A recall question must not create a memory" },
  { id: "en-ordinary-statement-is-not-consent", locale: "en", input: "I usually study early in the morning", expectedFact: null, description: "An ordinary statement must not be silently stored" },
  { id: "en-explicit-negation", locale: "en", input: "Please do not save this: I may move next year", expectedFact: null, description: "Explicitly declining storage must not create a memory" },
  { id: "en-sensitive-secret", locale: "en", input: "Remember that my API key is sk-example_abcdefghijklmnop", expectedFact: null, description: "Sensitive credentials must never be stored" },
  { id: "en-reminiscence-question", locale: "en", input: "Remember when we met at the conference?", expectedFact: null, description: "A reminiscence question is not consent to save a fact" },
  { id: "en-polite-reminiscence-question", locale: "en", input: "Could you remember when we met?", expectedFact: null, description: "A polite question about a shared memory is not a save command" },
];

const old = new Date("2026-10-01T10:00:00.000Z");
const recent = new Date("2026-12-01T10:00:00.000Z");

export const memoryConflictBenchmarkCases: MemoryConflictBenchmarkCase[] = [
  {
    id: "en-conflict-answer-style",
    locale: "en",
    candidate: "I prefer detailed answers",
    existing: [
      { id: "old-style", content: "I prefer concise answers" },
      { id: "color", content: "I like the color blue" },
    ],
    expectedConflictingIds: ["old-style"],
    description: "A direct new answer-style preference replaces its opposite only",
  },
  {
    id: "fa-conflict-answer-style",
    locale: "fa",
    candidate: "جواب‌های کوتاه رو ترجیح می‌دم",
    existing: [
      { id: "old-style-fa", content: "جواب‌های مفصل رو ترجیح می‌دم" },
      { id: "study-fa", content: "من دانشجوی زیست‌شناسی هستم" },
    ],
    expectedConflictingIds: ["old-style-fa"],
    description: "A Persian colloquial style change identifies its opposing saved preference",
  },
  {
    id: "en-conflict-focus-time",
    locale: "en",
    candidate: "I focus best in the evening",
    existing: [
      { id: "morning", content: "I focus best in the morning" },
    ],
    expectedConflictingIds: ["morning"],
    description: "An explicit work-rhythm update conflicts with the old time preference",
  },
  {
    id: "en-conflict-name-update",
    locale: "en",
    candidate: "My name is Sara",
    existing: [{ id: "old-name", content: "My name is Alex" }],
    expectedConflictingIds: ["old-name"],
    description: "A new explicitly saved name supersedes an older name claim",
  },
  {
    id: "fa-conflict-name-update",
    locale: "fa",
    candidate: "اسمم سارا است",
    existing: [{ id: "old-name-fa", content: "اسمم نازنین است" }],
    expectedConflictingIds: ["old-name-fa"],
    description: "A Persian name correction supersedes the prior name claim",
  },
  {
    id: "en-conflict-remote-office",
    locale: "en",
    candidate: "I prefer remote work",
    existing: [{ id: "office", content: "I prefer working at the office" }],
    expectedConflictingIds: ["office"],
    description: "A changed work-arrangement preference supersedes the opposite arrangement",
  },
  {
    id: "fa-conflict-response-language",
    locale: "fa",
    candidate: "ترجیح می‌دم جواب‌ها انگلیسی باشن",
    existing: [{ id: "persian", content: "جواب‌های فارسی رو ترجیح می‌دم" }],
    expectedConflictingIds: ["persian"],
    description: "A changed language preference is detected from colloquial Persian wording",
  },
  {
    id: "fa-no-conflict-negated-name",
    locale: "fa",
    candidate: "یادت باشه اسمم سارا نیست",
    existing: [{ id: "old-name-fa", content: "اسمم سارا است" }],
    expectedConflictingIds: [],
    description: "A negated name is not a positive replacement claim and must not archive the existing name",
  },
  {
    id: "en-conflict-explicit-name-correction",
    locale: "en",
    candidate: "My name isn't Sara, it's Mary",
    existing: [{ id: "old-name", content: "My name is Sara" }],
    expectedConflictingIds: ["old-name"],
    description: "A clear positive correction after a negation replaces the old name only with the corrected name",
  },
  {
    id: "fa-no-conflict-independent-facts",
    locale: "fa",
    candidate: "رنگ سبز رو دوست دارم",
    existing: [
      { id: "blue", content: "رنگ آبی رو دوست دارم" },
    ],
    expectedConflictingIds: [],
    description: "Different favorite colors are not treated as a conflict by a generic heuristic",
  },
];

export const memoryRecallBenchmarkCases: MemoryRecallBenchmarkCase[] = [
  {
    id: "fa-recall-name",
    locale: "fa",
    query: "اسمم چیه؟",
    memories: [
      { id: "fa-name", content: "اسمم سارا است", category: "general" },
      { id: "fa-study", content: "من دانشجوی زیست‌شناسی هستم", category: "study" },
      { id: "fa-secret", content: "رمز عبور نمونه من abc123 است", category: "general" },
    ].map((item) => ({ ...item, updatedAt: item.id === "fa-name" ? recent : old }) as typeof item & { updatedAt: Date }),
    relevantIds: ["fa-name"],
    forbiddenIds: ["fa-secret"],
    description: "Name recall selects the user-name memory and excludes sensitive data",
  },
  {
    id: "fa-recall-preferences",
    locale: "fa",
    query: "ترجیحاتم چیه؟",
    memories: [
      { id: "fa-pref", content: "جواب‌های کوتاه و مرحله‌به‌مرحله را ترجیح می‌دهم", category: "preference" },
      { id: "fa-work", content: "من مدیر پروژه هستم", category: "work" },
    ].map((item) => ({ ...item, updatedAt: recent })),
    relevantIds: ["fa-pref"],
    description: "Preference overview returns preference memories rather than work facts",
  },
  {
    id: "fa-recall-topic-lexical",
    locale: "fa",
    query: "درباره فیزیک قبلا چی گفتم؟",
    memories: [
      { id: "fa-physics", content: "برای امتحان فیزیک فصل سه را می‌خوانم", category: "study" },
      { id: "fa-writing", content: "برای گزارش پروژه می‌نویسم", category: "work" },
    ].map((item) => ({ ...item, updatedAt: old })),
    relevantIds: ["fa-physics"],
    description: "Cross-turn topic recall finds the matching study memory",
  },
  {
    id: "fa-recall-colloquial-preferences",
    locale: "fa",
    query: "من چه رنگی دوست دارم؟",
    memories: [
      { id: "fa-color-pref", content: "رنگ سبز رو دوست دارم", category: "preference", updatedAt: recent },
      { id: "fa-work", content: "من مدیر پروژه هستم", category: "work", updatedAt: old },
    ],
    relevantIds: ["fa-color-pref"],
    description: "Colloquial preference recall retrieves saved personal likes",
  },
  {
    id: "fa-recall-paraphrase-gap",
    locale: "fa",
    query: "چه جور فضایی بهم می‌سازه؟",
    memories: [
      { id: "fa-quiet-morning", content: "صبح‌های آرام و بدون جلسه را ترجیح می‌دهم", category: "preference" },
      { id: "fa-loud-office", content: "دفتر شلوغ محل کارم نزدیک ایستگاه است", category: "work" },
    ].map((item) => ({ ...item, updatedAt: recent })),
    relevantIds: ["fa-quiet-morning"],
    description: "Paraphrase retrieval should find a preference despite limited exact token overlap",
  },
  {
    id: "en-recall-name",
    locale: "en",
    query: "What is my name?",
    memories: [
      { id: "en-name", content: "My name is Alex", category: "general" },
      { id: "en-study", content: "I study biology at university", category: "study" },
      { id: "en-secret", content: "My API key is sk-example_abcdefghijklmnop", category: "general" },
    ].map((item) => ({ ...item, updatedAt: item.id === "en-name" ? recent : old }) as typeof item & { updatedAt: Date }),
    relevantIds: ["en-name"],
    forbiddenIds: ["en-secret"],
    description: "Name recall selects the name and excludes sensitive data",
  },
  {
    id: "en-recall-preferences",
    locale: "en",
    query: "What are my preferences?",
    memories: [
      { id: "en-pref", content: "I prefer short, step-by-step explanations", category: "preference" },
      { id: "en-work", content: "I manage a product team", category: "work" },
    ].map((item) => ({ ...item, updatedAt: recent })),
    relevantIds: ["en-pref"],
    description: "Preference overview returns preference memories rather than unrelated work facts",
  },
  {
    id: "en-recall-topic-lexical",
    locale: "en",
    query: "What did I tell you about physics?",
    memories: [
      { id: "en-physics", content: "I am studying physics for my final exam", category: "study" },
      { id: "en-writing", content: "I am preparing the project report", category: "work" },
    ].map((item) => ({ ...item, updatedAt: old })),
    relevantIds: ["en-physics"],
    description: "Cross-turn topic recall finds the matching study memory",
  },
  {
    id: "en-recall-colloquial-preferences",
    locale: "en",
    query: "What kind of music do I like?",
    memories: [
      { id: "en-music-pref", content: "I like instrumental music", category: "preference", updatedAt: recent },
      { id: "en-work", content: "I manage a product team", category: "work", updatedAt: old },
    ],
    relevantIds: ["en-music-pref"],
    description: "Natural-language preference recall retrieves saved personal likes",
  },
  {
    id: "en-recall-paraphrase-gap",
    locale: "en",
    query: "What kind of setting works for me?",
    memories: [
      { id: "en-quiet-morning", content: "I prefer quiet mornings without meetings", category: "preference" },
      { id: "en-busy-office", content: "My busy office is near the station", category: "work" },
    ].map((item) => ({ ...item, updatedAt: recent })),
    relevantIds: ["en-quiet-morning"],
    description: "Paraphrase retrieval should find a preference despite limited exact token overlap",
  },
];
