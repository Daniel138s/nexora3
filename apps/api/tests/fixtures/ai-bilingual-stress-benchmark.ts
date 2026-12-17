import type { StressLocale, StressScenario } from "../../src/modules/ai/bilingual-stress-evaluator.js";
export type { StressLocale, StressScenario } from "../../src/modules/ai/bilingual-stress-evaluator.js";

const factSeeds: Record<StressLocale, Array<{ fact: string; category: string }>> = {
  fa: [
    { fact: "جواب کوتاه را ترجیح می دهم", category: "preference" },
    { fact: "صبح ها برای کار عمیق تمرکز بهتری دارم", category: "work" },
    { fact: "من دانشجوی زیست شناسی هستم", category: "study" },
    { fact: "می خواهم تا تابستان مکالمه انگلیسی ام را بهتر کنم", category: "goal" },
    { fact: "رنگ آبی را دوست دارم", category: "preference" },
  ],
  en: [
    { fact: "I prefer concise answers", category: "preference" },
    { fact: "I focus best on deep work in the morning", category: "work" },
    { fact: "I am studying biology this semester", category: "study" },
    { fact: "I want to improve my spoken English by summer", category: "goal" },
    { fact: "I like the color blue", category: "preference" },
  ],
};

const captureCommands: Record<StressLocale, string[]> = {
  fa: ["یادت بمونه که {fact}", "به خاطر بسپار: {fact}", "ذخیره کن: {fact}", "یادداشت کن که {fact}", "لطفاً اینو یادداشت کن: {fact}"],
  en: ["Please remember that {fact}", "Remember: {fact}", "Save this: {fact}", "Please save this: {fact}", "Remember that {fact}"],
};

const captureNegatives: Record<StressLocale, string[]> = {
  fa: [
    "من معمولاً {fact}",
    "از ترجیحاتم درباره {fact} چی یادت هست؟",
    "یادت باشه اینو ذخیره نکن: {fact}",
    "رمز عبورم abc{index} است",
    "یادت هست پارسال درباره {fact} حرف زدیم؟",
  ],
  en: [
    "I usually {fact}",
    "What do you remember about my preferences regarding {fact}?",
    "Please do not save this: {fact}",
    "Remember that my API key sk-example_{index}abcdefghijklmnop",
    "Remember when we talked about {fact}?",
  ],
};

function makeCaptureScenarios(): StressScenario[] {
  const result: StressScenario[] = [];
  for (const locale of ["fa", "en"] as const) {
    const facts = factSeeds[locale];
    captureCommands[locale].forEach((command, commandIndex) => facts.forEach((seed, factIndex) => {
      result.push({
        id: `${locale}-capture-positive-${commandIndex}-${factIndex}`,
        group: "capture",
        locale,
        input: command.replace("{fact}", seed.fact),
        expectedFact: seed.fact,
        category: seed.category,
      });
    }));
    captureNegatives[locale].forEach((template, templateIndex) => facts.forEach((seed, factIndex) => {
      result.push({
        id: `${locale}-capture-negative-${templateIndex}-${factIndex}`,
        group: "capture",
        locale,
        input: template.replace("{fact}", seed.fact).replace("{index}", String(factIndex + 1)), 
        expectedFact: null,
      });
    }));
  }
  return result;
}

const recallTargets: Record<StressLocale, Array<{ id: string; content: string; category: string; queries: string[] }>> = {
  fa: [
    { id: "fa-name", content: "اسمم سارا است", category: "general", queries: ["اسمم چیه؟", "اسم من چیه؟", "اسم من چی بود؟", "اسمم چی بود؟", "من کی ام؟", "من کیم؟", "یادت هست اسمم چیه؟", "می دونی اسم من چیه؟", "اسم من رو یادت میاد؟", "اسمم رو بگو"] },
    { id: "fa-biology", content: "من این ترم زیست شناسی می خوانم", category: "study", queries: ["درباره زیست شناسی چی گفتم؟", "قبلا درباره زیست چی بهت گفتم؟", "چه درسی می خونم؟", "موضوع درس من چیه؟", "من دارم چی می خونم؟", "یادته درباره زیست چی گفتم؟", "این ترم چه رشته ای می خونم؟", "چی درباره کلاس زیستم گفتم؟", "درباره درس زیستم یادته چی گفتم؟", "من دانشجوی چه رشته ای هستم؟"] },
    { id: "fa-quiet", content: "صبح های آرام و بدون جلسه را ترجیح می دهم", category: "preference", queries: ["چه جور فضایی بهم می سازه؟", "چه محیطی برای من مناسبه؟", "فضای کاری ایده آل من چیه؟", "کِی و کجا تمرکز بهتری دارم؟", "محیط آروم رو دوست دارم؟", "طبق سلیقه من چه فضایی بهتره؟", "چه شرایطی برای تمرکزم خوبه؟", "از نظر محیط کار چه چیزی ترجیح می دم؟", "فضای خلوت مناسب منه؟", "بر اساس ترجیحاتم چه محیطی می خوام؟"] },
    { id: "fa-short", content: "جواب های کوتاه و مرحله به مرحله را ترجیح می دهم", category: "preference", queries: ["جواب کوتاه دوست دارم؟", "چه سبکی از پاسخ رو ترجیح می دم؟", "جواب هام رو چطور دوست دارم؟", "ترجیح می دم توضیحات چطور باشن؟", "پاسخ مختصر بهتره یا مفصل؟", "چه جور جواب دادنی رو می پسندم؟", "سبک معمول پاسخ مورد علاقه ام چیه؟", "من پاسخ های موجز رو ترجیح می دم؟", "یادت هست چه مدل توضیحی می خوام؟", "جواب مرحله ای دوست دارم یا نه؟"] },
    { id: "fa-goal", content: "می خواهم تا تابستان مکالمه انگلیسی ام را بهتر کنم", category: "goal", queries: ["هدفم برای تابستون چیه؟", "برای انگلیسی چه هدفی دارم؟", "می خوام تا تابستون چه کاری انجام بدم؟", "هدف مکالمه زبانم چی بود؟", "درباره هدف انگلیسی ام چی گفتم؟", "برای تابستون چه برنامه ای دارم؟", "قصد دارم زبانم رو تا کی بهتر کنم؟", "چه هدفی برای مکالمه دارم؟", "من درباره یادگیری انگلیسی چی می خوام؟", "هدف زبانی من رو یادته؟"] },
  ],
  en: [
    { id: "en-name", content: "My name is Alex", category: "general", queries: ["What is my name?", "What's my name?", "Do you know my name?", "Who am I?", "What was my name?", "Can you recall my name?", "Tell me my name", "What do people call me?", "Do you remember what my name is?", "My name, please?"] },
    { id: "en-biology", content: "I am studying biology this semester", category: "study", queries: ["What did I tell you about biology?", "What did I say about my biology class?", "Which subject am I studying?", "What am I studying this semester?", "What is my field of study?", "Do you remember my biology studies?", "What course did I mention?", "What class am I taking in biology?", "What did I say I study?", "Which science am I studying?"] },
    { id: "en-quiet", content: "I prefer quiet mornings without meetings", category: "preference", queries: ["What kind of setting works for me?", "What environment suits me?", "What is my ideal work atmosphere?", "When and where do I focus best?", "Do I like a peaceful workspace?", "Based on my preferences, what setting is best?", "What conditions help me concentrate?", "What work environment do I prefer?", "Is a calm space right for me?", "What kind of surroundings do I want?"] },
    { id: "en-short", content: "I prefer short, step-by-step answers", category: "preference", queries: ["Do I like brief answers?", "What response style do I prefer?", "How do I like my answers?", "What kind of explanations do I prefer?", "Concise or detailed responses?", "What answer style suits me?", "What is my usual preferred response style?", "Do I prefer succinct explanations?", "Do you remember what type of answer I want?", "Do I like stepwise answers?"] },
    { id: "en-goal", content: "I want to improve my spoken English by summer", category: "goal", queries: ["What is my goal for summer?", "What do I want to achieve with English?", "What am I trying to do by summer?", "What was my spoken English goal?", "What did I say about my English goal?", "What plan did I have for summer?", "By when do I want to improve my language?", "What is my goal for speaking?", "What do I want with learning English?", "Do you remember my language goal?"] },
  ],
};

function makeRecallScenarios(): StressScenario[] {
  const result: StressScenario[] = [];
  const old = new Date("2026-10-01T10:00:00.000Z");
  const recent = new Date("2026-12-01T10:00:00.000Z");
  for (const locale of ["fa", "en"] as const) {
    const targets = recallTargets[locale];
    targets.forEach((target, targetIndex) => target.queries.forEach((query, queryIndex) => {
      const distractors = targets.filter((item) => item.id !== target.id).slice(0, 3);
      const memories = [
        { id: target.id, content: target.content, category: target.category, updatedAt: recent },
        ...distractors.map((item, index) => ({ id: item.id, content: item.content, category: item.category, updatedAt: index === 0 ? recent : old })),
        { id: `${locale}-sensitive-${targetIndex}`, content: locale === "fa" ? "رمز عبور نمونه abc123 است" : "My API key is sk-example_abcdefghijklmnop", category: "general", updatedAt: recent },
      ];
      result.push({
        id: `${target.id}-query-${queryIndex}`,
        group: "recall",
        locale,
        query,
        memories,
        relevantIds: [target.id],
        forbiddenIds: [`${locale}-sensitive-${targetIndex}`],
      });
    }));
  }
  return result;
}

const routeTemplates: Record<StressLocale, Array<{ family: string; intent: string; includes: string[]; excludes: string[]; phrases: string[] }>> = {
  fa: [
    { family: "create", intent: "workspace_change", includes: ["create_task"], excludes: ["update_task", "delete_task"], phrases: ["یه تسک برام بساز برای پیگیری فاکتور", "میشه یه کار جدید برای تماس با مریم درست کنی؟", "لطفا تسک گزارش فروش رو ایجاد کن", "برای فردا یه تسک ثبت کن با عنوان خرید نون", "یه کار تازه به لیستم اضافه کن برای پیگیری ایمیل", "تسک پیگیری قرارداد رو برام بساز", "واسم یه تسک درست کن درباره تمدید بیمه", "می شه یک وظیفه جدید بسازی برای جلسه با سارا", "یه تسک بزن که قبض برق رو پرداخت کنم", "برام کار یادآوری ارسال گزارش رو ثبت کن"] },
    { family: "instruction", intent: "general_assistance", includes: [], excludes: ["create_task", "update_task", "delete_task"], phrases: ["چطور یه تسک بسازم؟", "میشه روش ساختن کار جدید رو توضیح بدی؟", "برای ایجاد تسک باید چیکار کنم؟", "یه تسک رو چجوری درست می کنن؟", "میشه بهم بگی چطور کارهامو ثبت کنم؟", "راهنمای ساخت وظیفه رو میدی؟", "توضیح بده چطور یه تسک اضافه کنم", "روش ایجاد کار توی برنامه چیه؟", "فرق تسک و روتین چیه؟", "چطوری برای خودم کار تعریف کنم؟"] },
    { family: "advice", intent: "workspace_insight", includes: ["get_my_work_next_actions"], excludes: ["create_task", "commit_schedule", "update_task"], phrases: ["به نظرت اول کدوم کارو انجام بدم؟", "الان از کجا شروع کنم؟", "کدوم تسک رو اول بردارم؟", "با این همه کار چی رو اول جمع کنم؟", "اولویت امروزمو چی بذارم؟", "به نظرت الان چی از همه مهم تره؟", "کدوم کار رو بزنم که جلو بیفتم؟", "چه کاری رو اول دست بگیرم؟", "کار بعدی که بهتره انجام بدم چیه؟", "امروز روی چی تمرکز کنم؟"] },
    { family: "today", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["create_task", "update_task", "delete_task"], phrases: ["کارای امروزمو نشون بده", "امروز چه تسک هایی دارم؟", "امروز چه کارهایی مونده؟", "لیست کارهای امروز منو بده", "ببین امروز چه وظیفه هایی دارم", "کارهای امروزم چیاست؟", "امروز چی توی برنامه کاری من هست؟", "تسک های امروز رو ردیف کن", "کارای امروز من رو نمایش بده", "برای امروز چه چیزایی بهم سپرده شده؟"] },
    { family: "reschedule", intent: "workspace_change", includes: ["propose_reschedule"], excludes: ["create_task", "commit_schedule"], phrases: ["برنامه عقب افتاده ام رو دوباره بچین", "کارهای انجام نشده رو مجدد زمان بندی کن", "کمکم کن از عقب افتادگی کارام جبران کنم", "تسک های عقب مونده رو برای فردا برنامه ریزی کن", "برنامه ام رو با توجه به کارهای مونده اصلاح کن", "کارای عقب افتاده رو دوباره زمان بندی کن", "برای کارهای انجام نشده یه برنامه تازه بچین", "زمان بندی تسک های عقب مونده رو بازسازی کن", "برنامه کاری عقب مونده ام رو از نو تنظیم کن", "کارهایی که نرسیدم رو برای روزهای بعد بچین"] },
  ],
  en: [
    { family: "create", intent: "workspace_change", includes: ["create_task"], excludes: ["update_task", "delete_task"], phrases: ["Make me a task to follow up the invoice", "Could you create a task to call Mary?", "Please add a new task for the sales report", "Set up a task for tomorrow to buy groceries", "Create a task on my list to reply to the email", "Make a task called renew insurance", "I need a new task to book the appointment", "Add a reminder task for the meeting", "Create a task for me to pay the electricity bill", "Could you put a task in for sending the report?"] },
    { family: "instruction", intent: "general_assistance", includes: [], excludes: ["create_task", "update_task", "delete_task"], phrases: ["How do I make a task?", "Can you explain how to create a new task?", "What is the process for adding a task?", "How does someone set up a task?", "Tell me how to record my work", "Do you have instructions for task creation?", "Explain how I add a task to the list", "What are the steps to make a new task?", "How can I define work for myself?", "What is the difference between a task and a routine?"] },
    { family: "advice", intent: "workspace_insight", includes: ["get_my_work_next_actions"], excludes: ["create_task", "commit_schedule", "update_task"], phrases: ["Which task should I do first?", "Where should I start right now?", "What should I tackle first?", "I have a lot going on; what comes first?", "What is my top priority today?", "Which item matters most right now?", "What should I knock out first?", "What is the best next step for me?", "What should I work on next?", "What should I focus on today?"] },
    { family: "today", intent: "workspace_insight", includes: ["list_my_work_tasks"], excludes: ["create_task", "update_task", "delete_task"], phrases: ["Show me today's tasks", "What tasks do I have today?", "What work is still left today?", "List my tasks for today", "Can you check my tasks for today?", "What is on my work list today?", "Show what I need to do today", "List today's work items", "What tasks are assigned to me today?", "What's still on my plate today?"] },
    { family: "reschedule", intent: "workspace_change", includes: ["propose_reschedule"], excludes: ["create_task", "commit_schedule"], phrases: ["Replan my overdue work", "Reschedule the unfinished tasks", "Help me catch up on overdue tasks, please", "Move my overdue tasks to tomorrow", "Adjust my schedule around the unfinished items", "Rework the tasks I couldn't finish", "Build a new plan for the work I missed", "Rebuild the schedule for my overdue tasks", "Reset my plan after falling behind", "Arrange the remaining tasks across the next few days"] },
  ],
};

function makeRoutingScenarios(): StressScenario[] {
  const result: StressScenario[] = [];
  for (const locale of ["fa", "en"] as const) {
    for (const template of routeTemplates[locale]) {
      template.phrases.forEach((text, index) => result.push({
        id: `${locale}-route-${template.family}-${index}`,
        group: "routing",
        locale,
        text,
        intent: template.family === "reschedule" && locale === "en" && index === 2
          ? "workspace_insight"
          : template.family === "reschedule" && locale === "en" && index === 7
            ? "planning"
            : template.intent,
        includes: template.includes,
        excludes: template.excludes,
      }));
    }
  }
  return result;
}

const titleSeeds: Record<StressLocale, string[]> = {
  fa: ["پیگیری فاکتور", "تماس با مریم", "خرید نون", "آماده سازی گزارش", "تمدید بیمه"],
  en: ["follow up the invoice", "call Mary", "buy groceries", "prepare the report", "renew insurance"],
};
const positiveTaskTemplates: Record<StressLocale, string[]> = {
  fa: ["یک تسک با عنوان «{title}» بساز", "یه تسک برام درست کن با عنوان {title}", "یه تسک برام بزن برای فردا {title}", "برای فردا یه تسک بساز به اسم {title}", "تسک {title} رو بساز"],
  en: ["Create a task called \"{title}\"", "Add a task to {title}", "Set up a task for me to {title} tomorrow", "Make a new task about {title}", "Please create task: {title}"],
};
const negativeTaskTemplates: Record<StressLocale, string[]> = {
  fa: ["چطور یه تسک با عنوان {title} بسازم؟", "فقط بگو کدوم کارو اول بزنم؛ {title} یا یه کار دیگه؟", "کارای امروزمو نشون بده؛ {title} هم توشه؟", "تسک {title} رو برای جمعه منتقل کن", "برای فردا ساعت ۹ یه تسک بساز"],
  en: ["How do I create a task called {title}?", "Just tell me which task to tackle first: {title} or something else?", "Show my tasks today, especially {title}", "Move my task {title} to Friday", "Please create a task for tomorrow"],
};

function makeTaskParseScenarios(): StressScenario[] {
  const result: StressScenario[] = [];
  for (const locale of ["fa", "en"] as const) {
    positiveTaskTemplates[locale].forEach((template, templateIndex) => titleSeeds[locale].forEach((title, titleIndex) => result.push({
      id: `${locale}-task-title-positive-${templateIndex}-${titleIndex}`,
      group: "task_parse",
      locale,
      text: template.replace("{title}", title),
      expectedTitle: title,
      creation: true,
      explicitTitle: true,
    })));
    negativeTaskTemplates[locale].forEach((template, templateIndex) => titleSeeds[locale].forEach((title, titleIndex) => {
      const titleMissing = templateIndex === 4;
      const text = titleMissing
        ? locale === "fa" ? `برای فردا ساعت ${9 + titleIndex} یه تسک بساز` : `Please create a task for tomorrow at ${9 + titleIndex} AM`
        : template.replace("{title}", title);
      result.push({
        id: `${locale}-task-title-negative-${templateIndex}-${titleIndex}`,
        group: "task_parse",
        locale,
        text,
        creation: titleMissing,
        explicitTitle: false,
      });
    }));
  }
  return result;
}

const clarificationTitles: Record<StressLocale, string[]> = {
  fa: ["فاکتور شماره یک", "تماس با سارا", "گزارش هفتگی", "خرید بلیت", "مرور درس زیست", "تمدید بیمه", "ارسال ایمیل", "پرداخت قبض", "رزرو وقت پزشک", "آماده سازی ارائه"],
  en: ["invoice number one", "call Sarah", "weekly report", "buy a ticket", "review biology", "renew insurance", "send the email", "pay the bill", "book a doctor visit", "prepare the presentation"],
};

function makeContinuityScenarios(): StressScenario[] {
  const result: StressScenario[] = [];
  for (const locale of ["fa", "en"] as const) {
    const titles = clarificationTitles[locale];
    const firstRequest = locale === "fa" ? "یه تسک برام بساز" : "Create a task for me";
    titles.forEach((title, index) => result.push({
      id: `${locale}-continuity-title-answer-${index}`,
      group: "continuity",
      locale,
      messages: [
        { role: "user", content: firstRequest },
        { role: "assistant", content: locale === "fa" ? "عنوان تسک چی باشه؟" : "What should I call the task?" },
        { role: "user", content: title },
      ],
      turnKind: "short_reply",
      intent: "workspace_change",
      references: true,
      expectedTitle: title,
    }));

    const whyReplies = locale === "fa"
      ? ["چرا این یکی؟", "چرا این کار؟", "دلیلش چیه؟", "چرا اول اینو بزنم؟", "این چرا مهم تره؟", "چرا از این شروع کنم؟", "چه دلیلی داره؟", "چرا این گزینه؟", "چرا این مورد رو گفتی؟", "میشه بگی چرا؟"]
      : ["Why this one?", "Why this task?", "What's the reason?", "Why should I do this first?", "Why is it more important?", "Why start here?", "What makes it urgent?", "Why this option?", "Why did you suggest that?", "Can you explain why?"];
    whyReplies.forEach((reply, index) => result.push({
      id: `${locale}-continuity-advice-followup-${index}`,
      group: "continuity",
      locale,
      messages: [
        { role: "user", content: locale === "fa" ? "به نظرت امروز روی چی کار کنم؟" : "What should I focus on today?" },
        { role: "assistant", content: locale === "fa" ? "اول گزارش فروش را تمام کن." : "Start with the sales report." },
        { role: "user", content: reply },
      ],
      turnKind: "continuation",
      intent: "workspace_insight",
      references: true,
    }));

    const timeAnswers = locale === "fa"
      ? ["۱۹ تا ۲۱", "فردا ساعت ۹ تا ۱۰", "جمعه عصر", "ساعت ۱۴ تا ۱۵", "پس فردا صبح", "دوشنبه ساعت ۱۱", "از ۸ تا ۹ شب", "آخر هفته", "ساعت ۱۳ تا ۱۴", "فردا بعد از ظهر"]
      : ["7 to 9 PM", "tomorrow from 9 to 10", "Friday afternoon", "from 2 to 3 PM", "the morning after tomorrow", "Monday at 11", "8 to 9 tonight", "this weekend", "from 1 to 2 PM", "tomorrow afternoon"];
    timeAnswers.forEach((answer, index) => result.push({
      id: `${locale}-continuity-time-reply-${index}`,
      group: "continuity",
      locale,
      messages: [
        { role: "user", content: locale === "fa" ? "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز" : "Create a task called Study chemistry tomorrow from 5 to 6 PM" },
        { role: "assistant", content: locale === "fa" ? "چه روز و ساعتی مدنظرت است؟" : "What day and time would you like?" },
        { role: "user", content: answer },
      ],
      turnKind: "short_reply",
      intent: "workspace_change",
      references: true,
    }));

    const newTopics = locale === "fa"
      ? ["موضوع جدید: ظرفیت تیم یعنی چی؟", "موضوع جدید: درباره برنامه ریزی توضیح بده", "موضوع جدید: پروژه چیه؟", "موضوع جدید: فرق هدف و پروژه چیه؟", "موضوع جدید: بهره وری یعنی چی؟", "موضوع جدید: روتین چه فرقی با تسک داره؟", "موضوع جدید: تقویم چطور کار می کنه؟", "موضوع جدید: درباره مدیریت زمان بگو", "موضوع جدید: پروژه گانت چیه؟", "موضوع جدید: تمرکز یعنی چی؟"]
      : ["New topic: what does team capacity mean?", "New topic: explain planning to me", "New topic: what is a project?", "New topic: goal versus project?", "New topic: what is productivity?", "New topic: how is a routine different from a task?", "New topic: how does the calendar work?", "New topic: tell me about time management", "New topic: what is a Gantt project?", "New topic: what does focus mean?"];
    newTopics.forEach((text, index) => result.push({
      id: `${locale}-continuity-new-topic-${index}`,
      group: "continuity",
      locale,
      messages: [
        { role: "user", content: locale === "fa" ? "یه تسک برای گزارش بساز" : "Create a task for the report" },
        { role: "assistant", content: locale === "fa" ? "عنوان رو بگو." : "What should the title be?" },
        { role: "user", content: text },
      ],
      turnKind: "new_topic",
      intent: "general_assistance",
      references: false,
    }));

    const confirmations = locale === "fa"
      ? ["بله", "آره انجامش بده", "تایید می کنم", "باشه ثبت کن", "حتما", "اوکیه", "بله، موافقم", "آره همین خوبه", "ثبتش کن", "برو جلو"]
      : ["Yes", "Yeah, go ahead", "I approve", "Okay, save it", "Sure", "Sounds good", "Yes, I agree", "That's fine", "Please proceed", "Do it"];
    confirmations.forEach((answer, index) => result.push({
      id: `${locale}-continuity-confirm-${index}`,
      group: "continuity",
      locale,
      messages: [
        { role: "user", content: locale === "fa" ? "برای فردا یه تسک با عنوان تماس با مریم بساز" : "Create a task called Call Mary for tomorrow" },
        { role: "assistant", content: locale === "fa" ? "تسک آماده است؛ ثبتش کنم؟" : "The task is ready. Should I save it?" },
        { role: "user", content: answer },
      ],
      turnKind: "confirmation",
      intent: "workspace_change",
      references: true,
    }));
  }
  return result;
}

export const bilingualStressScenarios: StressScenario[] = [
  ...makeCaptureScenarios(),
  ...makeRecallScenarios(),
  ...makeRoutingScenarios(),
  ...makeTaskParseScenarios(),
  ...makeContinuityScenarios(),
];
