import type { ChatMessage } from "./chat.service.js";
import type { DialogueFrame, DialogueIntentHint } from "./dialogue-intelligence.js";
import type { ProviderMessage } from "./provider.js";
import { buildDialogueFrame, isInstructionalQuestion, normalizeDialogueText } from "./dialogue-intelligence.js";
import { classifySemanticIntent, type SemanticIntentFrame } from "./semantic-intent.js";
import { isExplicitCalendarRequest } from "./chat-action-planner.js";
import { analyzeUserUtterance, hasExplicitCalendarCommitDirective, isExplicitRescheduleDirective, isExplicitSchedulePlanDirective, isPersonalScheduleRead, isUserEffectForbidden } from "./user-utterance.js";

export type ChatContextIntent = Exclude<DialogueIntentHint, "follow_up">;

const TASK_CUE = /(?:\btask(?:s)?\b|\btodo\b|to-do|\bwork (?:items?|left|remaining|list)\b|\bwhat work.{0,20}left\b|\bwork to do\b|\bon my plate\b|\bwhat (?:do i need to do|i need to do|is left)\b|\b(?:everything|work) i missed\b|\bunfinished items\b|\bremaining items\b|\bfalling behind\b|\bbehind on work\b|برنامه کاری|کارها|کارهای|کارام|کارای|کار(?:های|ای).{0,12}(?:امروز|فردا)|وظایف|وظایفم|وظیفه(?:ها|های)?|تسک|تسک ها|تسک های|چند(?:\s+تا)?\s+کار|سپرده شده)/iu;
const GOAL_CUE = /(?:\bgoal(?:s)?\b|\bokrs?\b|\bobjectives?\b|هدف(?:ها|های|م)?|اهداف)/iu;
const GOAL_PLAN_CUE = /(?:\b(?:create|build|make|prepare|design|set up|draft)\b.{0,45}\b(?:goal|okr)\b(?:.{0,30}\b(?:plan|roadmap)\b)?|\bwant.{0,20}\b(?:goal|okr)\b.{0,20}\b(?:plan|roadmap)\b|\b(?:goal|okr)\b.{0,35}\b(?:plan|roadmap)\b.{0,20}\b(?:create|build|make|prepare|design|draft)\b|turn.{0,25}goal.{0,25}into.{0,20}(?:an? )?(?:execution )?plan|برای هدف.{0,40}برنامه|برنامه.{0,30}برای هدف|هدف.{0,100}(?:برنامه اجرایی|برنامه سه.?ماهه|برنامه فصلی|تبدیل کن)|(?:هدف|اهداف).{0,35}(?:برنامه.?ریزی|پلن).{0,25}(?:بساز|درست کن|ایجاد کن|طراحی کن)|(?:هدف|اهداف).{0,30}(?:بساز|درست کن|ایجاد کن|تعریف کن))/iu;
const GOAL_INTELLIGENCE_CUE = /(?:\b(?:feasible|feasibility|realistic|at risk|on track|goal risk|okr progress)\b|\brisk.{0,20}goal\b|\bgoal.{0,20}risk\b|\bprogress.{0,30}goal\b|\bgoal.{0,30}behind schedule\b|آیا.{0,30}هدف.{0,30}(?:واقع.?بینانه|شدنی)|هدف.{0,40}(?:واقع.?بینانه|شدنی|ریسک|عقب|پیشرفت|در معرض خطر)|هدف.{0,30}عقب.{0,20}برنامه|در معرض خطر.{0,20}هدف|پیشرفت.{0,20}هدف|وضعیت.{0,20}هدف)/iu;
const PROJECT_CUE = /(?:\bproject(?:s)?\b|پروژه(?:ها|های|م)?)/iu;
const SEARCH_CUE = /(?:\bsearch\b|\bfind\b|\blook for\b|جستجو|پیدا کن|بگرد)/iu;
const ANALYTICS_CUE = /(?:\banalytics\b|\bteam capacity\b|\bcapacity.{0,15}team\b|\bteam.{0,15}capacity\b|\bworkload\b|\bteam report\b|\bproject health\b|تحلیل|ظرفیت تیم|تیم.{0,12}ظرفیت|ظرفیت.{0,12}اعضا|ظرفیت آزاد|اعضای? در دسترس|بار کاری|بارکاری|فشار کاری|توزیع بار کاری|بیش.?ازحد مشغول|مشغول(?:تر)? از ظرفیت|overloaded|free capacity|available capacity|team availability|گزارش تیم|وضعیت پروژه)/iu;
const DOCUMENT_CUE = /(?:\bdocument(?:s)?\b|\bdocs?\b|\bwiki\b|\bnotes?\b|اسناد|سند(?:ها|های|م)?|مستند(?:ات)?|ویکی|یادداشت(?:ها|های|م)?)/iu;
const MEMBER_CUE = /(?:\bteam members?\b|\bmembers?\b|\bteammates?\b|\bassign(?:ed)?\b|\bassign to\b|\bowner\b|\bwho is on the team\b|اعضا|اعضای تیم|عضو(?:ان|های)?(?:\s+تیم)?|هم‌تیمی|همکار|تخصیص|مسئول|واگذار|بده به)/iu;
const ROUTINE_CUE = /(?:\broutin(?:e|es)\b|\bhabits?\b|عادت(?:ها|های|م)?|روتین(?:ها|های|م)?)/iu;
const CLASS_SCHEDULE_CUE = /(?:\bclasses?\b|\blessons?\b|کلاس(?:‌ها|ها)?|درس(?:ها|های)?)/iu;
const PERSONAL_CLASS_QUERY_CUE = /(?:دارم|دارن|کلاس.{0,12}(?:من|م)|درس.{0,12}(?:من|م))/iu;
const CALENDAR_CUE = /(?:\bcalendar\b|\bschedule\b|\bmeetings?\b|\bevents?\b|\bclasses?\b|\blessons?\b|کلاس(?:‌ها|ها)?|درس(?:ها|های)?|تقویم|رویداد|برنامه امروز|برنامه هفتگی|جلسه|زمان‌بندی|زمان بندی|زمان\s*(?:مطالعه|کار|تمرکز|ورزش|استراحت)|وقت\s*(?:مطالعه|کار|تمرکز|ورزش|استراحت)|بازه\s*(?:مطالعه|کار|تمرکز|ورزش|استراحت))/iu;
const PERSONAL_AGENDA_QUERY_CUE = /(?:\b(?:my agenda|my schedule|what(?:'s| is) on my (?:agenda|schedule))\b|(?:برنامه|برنامم|برنامه‌م)(?:ٔ?\s*من|م|‌م|‌ام)?\s*(?:چیه|چیست|چه خبر|دارم)|امروز\s*چه\s*برنامه(?:‌|\s)?ای\s*دارم)/iu;
const PERSONAL_ACTIVITY_CUE = /(?:\b(?:study|studying|reading|workout|exercise|focus|break|deep work|personal time|work block|work session|breakfast|lunch|dinner|meal|snack)\b|کار عمیق|مطالعه|درس خواندن|کتاب.?خوانی|ورزش|تمرکز|استراحت|زمان شخصی|زمان کار|وقت کار|ناهار|صبحانه|شام|میان.?وعده|وعده\s*غذایی)/iu;
const PROJECT_TIMELINE_CUE = /(?:\bgantt\b|\btimeline\b|\bmilestones?\b|project delivery|project delivery date|delivery date|project deadline|deadline.{0,20}project|when.{0,20}project.{0,20}(?:finish|complete|end|deliver)|project.{0,20}(?:finish|completion|delivery) date|نمودار گانت|گانت|تایم‌لاین|تایم لاین|مایلستون|نقطه عطف|تحویل پروژه|تاریخ.{0,20}تحویل.{0,15}پروژه|پروژه.{0,100}(?:کی|چه زمانی).{0,25}(?:تمام|تموم|تکمیل|تحویل)|(?:کی|چه زمانی).{0,40}پروژه.{0,35}(?:تمام|تموم|تکمیل|تحویل)|پیش.?بینی.{0,30}پروژه|زمان اتمام پروژه)/iu;
const RECURRENCE_CUE = /(?:\brecurr(?:ing|ence)?\b|\brepeat(?:ed|ing)?\b|every day|every night|every week|every month|daily|all (?:of )?this week|روزانه|هر\s*(?:روز|شب)|شب\s*ها|هفتگی|ماهانه|کل\s*این\s*هفته|(?:همه|تمام)\s*(?:روزهای\s*)?این\s*هفته|برای\s*(?:همه|کل)\s*این\s*هفته|این\s*هفته\s*هر\s*(?:روز|شب)|تکرار(?:ی| شود| کن| شونده)?)/iu;
const FOCUS_CUE = /(?:\bfocus\b|\bdeep work\b|\bconcentration\b|تمرکز|جلسات تمرکز)/iu;
const MEMORY_CUE = /(?:remember|memory|memories|what do you know about me|what do you remember|یادت هست|یادت میاد|یادت باشه|یادت بماند|به خاطر بسپار|ذخیره کن|یادداشت کن|چی از من می‌دونی|چه چیزی از من می‌دانی|حافظه|ترجیحم|ترجیحات من)/iu;
const CAPACITY_CUE = /(?:available time|time available|how much time (?:do i have|is available)|available hours|hours per week|capacity|workload|weekly hours|ساعت آزاد|زمان آزاد|ظرفیت|حجم کار|وقت دارم|چقدر وقت دارم|چقدر زمان دارم)/iu;
const PRIORITY_CUE = /(?:prioriti[sz]e|what should i do next|what should i (?:tackle|knock out) first|what comes first|top priority|which item matters most|best next step|what should i work on next|next best|which tasks?.{0,35}(?:first|next|start|tackle)|where should i start|safely defer|what could i.{0,20}defer|اولویت|اولویت‌بندی|اولویت بندی|از کجا شروع کنم|چه کاری را اول|چی رو اول جمع کنم|اولویت امروز.{0,20}چی بذارم|چی از همه مهم.?تره|کار بعدی.{0,25}(?:بهتره|باید)|امروز روی چی تمرکز کنم|(?:کدوم|کدام).{0,25}(?:کار|تسک|وظیفه).{0,20}(?:اول|بعد|شروع|بزن|انجام)|چی رو.{0,30}(?:به فردا|فردا).{0,10}(?:بنداز|موکول))/iu;
const RECOMMENDATION_CUE = /(\bwhat should i (?:do|work on|focus on|prioriti[sz]e)\b|\bwhat do you recommend\b|\bwhat(?:'s| is) (?:the )?(?:best|next) thing to do\b|\bcan you suggest what to (?:do|work on)\b|\bsuggest (?:what|something) i should (?:do|work on)\b|\brecommend.{0,30}(?:i do|work on|focus on|next)\b|\bwhat should (?:our|the) team focus on\b|\bwhat should i (?:tackle|knock out) first\b|\bwhat comes first\b|\btop priority\b|\bwhich item matters most\b|\bbest next step\b|\bwhat is the best next step\b|\bwhat should i work on next\b|\bwhich tasks?.{0,35}(?:first|next|start|tackle)\b|\bwhere should i start\b|\bwhat could i.{0,20}defer\b|\bsafely defer\b|\bwhat can i put off\b|چه کاری.{0,24}(?:اول|انجام بدم|بهتره)|چی رو اول جمع کنم|اولویت امروز.{0,20}چی بذارم|چی از همه مهم.?تره|کار بعدی.{0,25}(?:بهتره|باید)|امروز روی چی تمرکز کنم|چی کار کنم|چیکار کنم|پیشنهاد(?:ت|ات)?(?: چیه| چیست)?|چی پیشنهاد می.?کنی|پیشنهاد بده|به نظرت.{0,45}(?:چیکار|چه کار|کدام کار|روی چی|از کجا)|از کجا شروع کنم|اول چی کار کنم|اولویت(?:م|بندی)?(?: چیه| چیست)?|(?:کدوم|کدام).{0,25}(?:کار|تسک|وظیفه).{0,20}(?:اول|بعد|شروع|بزن|انجام)|چی رو.{0,30}(?:به فردا|فردا).{0,10}(?:بنداز|موکول)|برای امروز.{0,24}(?:چی|چه).{0,20}(?:کنم|پیشنهاد)|برای رسیدن به هدف.{0,40}(?:چه|چی).{0,30}(?:کنم|انجام بدم)|چه پیشنهادی.{0,40}(?:کار|عادت|برنامه|هدف|پروژه))/iu;
const TEAM_SCOPE_CUE = /(?:\b(?:our team|the team|team workspace|workspace)\b|تیم|گروه)/iu;
const PROGRESS_CUE = /(?:progress|پیشرفت|درصد انجام|چقدر جلو|چقدر پیشرفت)/iu;
const COUNT_CUE = /(?:\bhow many\b|\bcount\b|\bnumber of\b|چند(?:\s+تا)?\s*(?:تسک|وظیفه|کار|عضو|همکار|پروژه|هدف)|تعداد)/iu;
const TASK_PRIORITY_CUE = /(?:\b(?:high|urgent|critical)[- ]priority\b|\bpriority tasks?\b|\burgent tasks?\b|کارهای? مهم|تسک(?:[\s\u200c]*های)?[\s\u200c]*مهم|تسک(?:[\s\u200c]*های)?[\s\u200c]*فوری|کارهای? فوری)/iu;
const PERSONAL_CUE = /(?:\bmy\b|\bmine\b|\btoday(?:'s)?\b|\bthis week\b|\bfor me\b|show|list|check|find|من|امروز|این هفته|برای من|نشون بده|نشان بده|نمایش بده|لیست|بررسی کن)/iu;
const MY_WORK_CUE = /(?:\bmy\b|\bmine\b|\btoday(?:'s)?\b|\bthis week\b|\bfor me\b|\bdo I have\b|\bI have\b|\bassigned to me\b|\bmy workload\b|\bmy work\b|تقویم(?: شخصی)? من|تقویم شخصی|برنامه.{0,12}(?<![\p{L}\p{N}])من(?![\p{L}\p{N}])|کارهای من|کارام|وظایف من|وظیفه من|تسک من|تسک‌های من|تسک های من|(?:تسک|وظیفه|کار).{0,35}(?:من|م|ام)(?:\s|$)|کار شخصی من|برنامه شخصی|برن{1,2}ام(?:ه)?[\u200c]?(?:م|مو|ام|امو)|برای من|به من واگذار|به من سپرده|کار(?:ها|های).{0,18}(?<![\p{L}\p{N}])من(?![\p{L}\p{N}])|وظایف.{0,18}(?<![\p{L}\p{N}])من(?![\p{L}\p{N}])|تسک(?:ها|های|‌های)?.{0,18}(?<![\p{L}\p{N}])من(?![\p{L}\p{N}])|(?:کارای|کارام|کارهای|وظایف|تسک(?:\s+های?)?).{0,12}امروز(?:مو|م|\s+را|\s+رو)?|امروز.{0,35}(?:کار|تسک|وظیفه)|(?:کار|تسک|وظیفه).{0,20}(?:امروز|امروزم)|برنامه کاری من|بهم سپرده|به من سپرده|سپرده شده|assigned to me today)/iu;
const EXPLICIT_CHANGE_COMMAND = /^(?:(?:please|kindly)[,\s]+)?(?:(?:can|could|would)\s+you\s+)?(?:add|create|make|update|edit|change|move|reschedule|complete|mark|assign|set|delete|remove)\b|^(?:new|create new)\s+(?:task|project)\b/iu;
const PERSIAN_CHANGE_COMMAND = /(?:اضافه\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|بساز(?:ی|ید|م)?|درست\s+کن(?:ی|ید)?|تغییر بده|ویرایش کن|جابه.?جا کن|کامل کن|تکمیل کن|تموم کن|بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار بده(?:ی|ید)?|بنداز|ببر|دوباره انجام بده)/iu;
const PERSIAN_PLANNING_CUE = /(?:برنامه.{0,35}(?:می ?خواهم|می ?خوام|بچین|تنظیم|ریزی کن|برنامه.?ریزی کن|بساز|طراحی کن|سبک.?تر|متعادل|فشار.{0,10}کمتر)|پلن.{0,25}(?:بساز|بچین|تنظیم|طراحی|می ?خواهم|می ?خوام)|(?:سبک.?تر|متعادل).{0,20}(?:برنامه|روز))/iu;
// A status mention such as "show my overdue tasks" is read-only. Only explicit
// recovery/replanning language should expose the rescheduler.
const RESCHEDULE_CUE = /(?:\b(?:reschedule|replan|re.?schedule|catch up on|help me catch up|rebuild my schedule|rework my plan|lighten.{0,20}(?:plan|schedule|day)|make.{0,25}(?:plan|schedule|day).{0,15}lighter|move.{0,25}(?:work|task).{0,20}to tomorrow)\b|برنامه.{0,30}(?:سبک.?تر|متعادل|فشار.{0,10}کمتر)|(?:سبک.?تر|متعادل).{0,25}(?:برنامه|روز)|\b(?:help me )?catch up on (?:everything )?i missed\b|\bmove my overdue tasks? to tomorrow\b|\b(?:adjust|rework|rebuild|reorganize|rearrange|reset|arrange).{0,40}(?:unfinished|overdue|missed|remaining|couldn.t finish|falling behind|tasks?)\b|\bbuild a new plan.{0,30}missed\b|برنامه.{0,40}(?:کارهای? مونده|کارهای? انجام.?نشده).{0,30}(?:اصلاح|دوباره|از نو|تازه|بچین)|(?:کمکم کن|کمک کن).{0,25}عقب.?افتادگی.{0,20}جبران|عقب.?افتادگی.{0,20}کارام?.{0,20}جبران|تسک[\s\u200c]*(?:های?)?[\s\u200c]*عقب[\s\u200c]*مونده.{0,35}(?:فردا|برنامه.?ریزی|زمان.?بندی)|برنامه.?ریزی.{0,35}تسک[\s\u200c]*(?:های?)?[\s\u200c]*عقب.?مونده|زمان.?بندی.{0,30}تسک[\s\u200c]*(?:های?)?[\s\u200c]*عقب.?مونده.{0,20}بازسازی|برنامه.{0,30}(?:عقب.?افتاده|عقب.?مونده).{0,25}(?:از نو|دوباره|اصلاح|تنظیم)|برنامه.{0,30}(?:دوباره بچین|از نو بچین|بازچینی کن)|کارهای? انجام.?نشده.{0,25}(?:برنامه تازه|برنامه.?ریزی کن|بچین)|کارهایی که نرسیدم.{0,30}بچین|\b(?:missed|overdue|unfinished) tasks?\b.{0,35}\b(?:reschedule|replan|catch up|rework)\b|عقب(?: افتاد(?:م|ه)?|ماند(?:م|ه)?).{0,25}(?:دوباره|مجدد|اصلاح|بچین|برنامه.?ریزی)|(?:دوباره|مجدد|اصلاح).{0,25}(?:برنامه|زمان.?بندی).{0,25}(?:کار|تسک|عقب)|کارهای? انجام.?نشده.{0,25}(?:دوباره|مجدد|برنامه.?ریزی|زمان.?بندی)|تسک(?:های)? عقب.?افتاده.{0,25}(?:دوباره|مجدد|برنامه.?ریزی|زمان.?بندی)|جبران عقب.?افتادگی|از برنامه عقب.{0,25}(?:بچین|اصلاح|دوباره|مجدد))/iu;
const SCHEDULE_CUE = /(?:\bplan my (?:week|day|next week|upcoming week|next (?:seven|7) days)\b|\bweekly schedule\b|\bdaily schedule\b|\btime.?block(?:ing)?\b|\bschedule\b|تقویم|برنامه.{0,15}(?:امروز|فردا|روز|هفته|ماه)|برای.{0,15}(?:هفته|روز|فردا).{0,20}برنامه.?ریزی|برای این هفته.{0,20}برنامه|برنامه هفتگی|برنامه امروز|برنامه فردا|برنامه روزانه|برنامه این هفته|زمان.?بندی|ساعت های? آزاد|زمان آزاد)/iu;
const SCHEDULE_PROPOSAL_CUE = /(?:\b(?:plan|schedule|organize|adjust|rework|rebuild|optimize|build|create|make)\b.{0,40}\b(?:my|our|week|day|schedule|tasks?|workload|next|today|tomorrow)\b|\b(?:want|need)\b.{0,20}\b(?:a |my |our )?(?:weekly|daily) schedule\b|\b(?:create|build|make|plan)\b.{0,25}\b(?:weekly|daily) schedule\b|برنامه.{0,35}(?:بچین|تنظیم کن|تنظیم|بساز|برنامه.?ریزی کن|می.?خواهم|میخوام)|تنظیم.{0,20}برنامه|برای.{0,15}(?:هفته|روز|فردا).{0,20}برنامه.?ریزی|جبران عقب.?افتادگی)/iu;
const FLEXIBLE_CALENDAR_PLACEMENT_CUE = /(?:\b(?:choose|pick|find|look for).{0,35}\b(?:free|available|open).{0,35}\b(?:slot|time|calendar|schedule|it)\b|\bwhen.{0,25}\b(?:i'?m|i am).{0,20}\b(?:free|available)\b.{0,40}\b(?:put|place|schedule|book)\b|خودت.{0,35}(?:بذار|بزار|بگذار|تنظیم|انتخاب)|(?:زمان|وقت)(?:ش)?[^.!؟?]{0,35}(?:ببین|پیدا|انتخاب).{0,20}(?:کی|چه زمانی).{0,15}(?:آزاده|خالیه|خالی است).{0,25}(?:بذار|بزار|بگذار|قرار بده))/iu;

export function isFlexibleCalendarPlacementRequest(text: string): boolean {
  return FLEXIBLE_CALENDAR_PLACEMENT_CUE.test(normalizeDialogueText(text));
}
const EXPLICIT_PLAN_PROPOSAL_CUE = /(?:\b(?:show|suggest|propose|give me)\b.{0,30}\b(?:a\s+)?(?:proposed\s+)?(?:plan|schedule)\b|\bproposed\s+(?:plan|schedule)\b|برنامه.{0,25}(?:پیشنهاد بده|پیشنهاد کن|پیشنهادی)|پیشنهادی.{0,20}برنامه)/iu;
const APPLY_PROPOSED_PLAN_CUE = /(?:\b(?:apply|commit)\b.{0,35}\b(?:the\s+)?(?:proposed\s+)?(?:plan|schedule)\b|\bsave\s+(?:(?:the|my|our|this)\s+)?(?:proposed\s+)?(?:plan|schedule)\b|\b(?:plan|schedule)\b.{0,30}\b(?:apply|commit|save)\b|برنامه پیشنهادی.{0,25}(?:ثبت|اعمال|اجرا|ذخیره)|(?:ثبت|اعمال|اجرا|ذخیره).{0,25}برنامه پیشنهادی)/iu;
const DIRECT_AGENDA_REQUEST_CUE = /(?:\b(?:what|show|list|which|any)\b.{0,35}\b(?:my\s+)?(?:meetings?|events?|calendar|agenda|schedule)\b|\bmy\s+(?:meetings?|events?)\b.{0,30}\b(?:today|tomorrow|next week)\b|(?:چه|کدوم|کدام|نشون بده|نشان بده|نمایش بده|لیست کن).{0,28}(?:جلسه|رویداد|تقویم|برنامه).{0,35}(?:دارم|فردا|امروز|هفته)|(?:برنامه|تقویم)(?:(?:‌|\s*)(?:ام|م))?\s*(?:رو|را)?\s*(?:بررسی|چک|نگاه کن))/iu;
const AVAILABILITY_QUERY_CUE = /(?:\bwhen\s+(?:am\s+i|do\s+i)\s+free\b|\bwhat\s+time\s+do\s+i\s+have\b|\bwhen\s+do\s+i\s+have\s+(?:free\s+)?time\b|کِی\s*وقت\s*دارم|کی\s*وقت\s*دارم|وقت\s*آزاد(?:م|ی)?\s*(?:کی|چه\s*زمانی)|زمان\s*آزاد(?:م|ی)?\s*(?:کی|چه\s*زمانی))/iu;
const GOAL_OVERVIEW_QUERY_CUE = /\b(?:show|list|what is|what's|review)\b.{0,25}\bmy goal plan\b/iu;
const HYPOTHETICAL_OPERATION_CUE = /(?:\b(?:what if|what would happen if|if i)\b.{0,55}\b(?:delete|remove|reschedule|move|change|apply|cancel)\b|(?:اگه|اگر).{0,55}(?:حذف|پاک|جابه.?جا|تغییر|بازچینی|برنامه.?ریزی|بچین|زمان.?بندی))/iu;
const ADVISORY_RESCHEDULE_CUE = /(?:\b(?:should i|do you think i should|would it be better to)\b.{0,35}\b(?:reschedule|replan|move|change)\b|به نظرت.{0,40}(?:برنامه|جلسه).{0,30}(?:دوباره|عوض|تغییر|بازچینی))/iu;
// Colloquial Persian often uses inflected verbs such as بسازی؟، بزار and بذارم.
// A bare existing-task reference such as «این تسک رو توی تقویم بزار» is not creation.
const CREATE_TASK_CUE = /(?:\b(?:create|make|add|set\s+up)\s+(?:(?:me|my|a|an|the|new)\s+){0,3}tasks?\b|\bput\s+(?:(?:a|an|new)\s+)?tasks?\s+in\b(?!\s+(?:to|in|on)\s+(?:the\s+)?calendar)|(?:تسک|وظیفه|کار(?:ها|های)?)(?!\s*(?:رو|را))[^.!؟?]{0,80}?(?:بساز(?:ی|ید|م)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?|بذار(?:ی|ید|ش|شون|م)?|بزار(?:ی|ید|ش|شون|م)?|بگذار(?:ی|ید|ش|شون|م)?|قرار\s+بده(?:ی|ید)?)|(?:بساز(?:ی|ید)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?)[^.!؟?]{0,50}(?:تسک|وظیفه|کار(?:ها|های)?)|(?:یه|یک)\s+(?:تسک|وظیفه|کار)\s+(?:(?:برام|واسم)\s+)?بزن(?:ی|ید)?)/iu;
// A short colloquial request such as «یه کار برام درست کن برای مطالعه»
// explicitly asks for a task. Keep this narrower than CREATE_TASK_CUE so a
// standalone «زمان مطالعه ... بگذار» remains a calendar block, not a task.
const GENERIC_TASK_CREATE_CUE = /(?:\b(?:create|make|add)\s+(?:me\s+)?(?:a\s+)?task\b|(?:یه|یک)\s+کار\s+(?:(?:برام|واسم|برای\s+من)\s+)?(?:جدید\s+)?(?:بساز(?:ی|ید)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?))/iu;
const CALENDAR_WRITE_CUE = /(?:\b(?:breakfast|lunch|dinner|meal|snack)\b.{0,45}\b(?:schedule|add|put|book|every|daily)\b|\b(?:schedule|add|put|book)\b.{0,45}\b(?:breakfast|lunch|dinner|meal|snack)\b|(?:ناهار|صبحانه|شام|میان.?وعده|وعده\s*غذایی)[^.!؟?]{0,45}(?:بذار|بزار|بگذار(?:ید)?|قرار بده(?:ید)?|ثبت کن|اضافه کن)|\b(?:schedule|block|put|add)\b.{0,40}\b(?:study|studying|reading|workout|exercise|focus|break|deep work)\b|\b(?:study|studying|reading|workout|exercise|focus|break|deep work)\b.{0,40}\b(?:at|from|tomorrow|today)\b|\b(?:put|add|place|move|block)\b.{0,55}\b(?:on|in|to)\s+(?:(?:the|my)\s+)?calendar\b|\b(?:calendar|schedule)\b.{0,45}\b(?:put|add|place|move|block)\b|\bschedule\b.{0,45}\b(?:task|event|meeting|focus)\b|\b(?:create|add|make|book)\s+(?:(?:a|an|the|new|team|project|client)\s+){0,3}(?:meeting|event|appointment)\b|\bput\s+(?:(?:a|an|the)\s+)?(?:study|reading|workout|exercise|focus|break)\s+(?:session|block).{0,35}calendar\b|(?:توی|داخل|به|در)\s*(?:تقویم|برنامه|برنامم|برنامه‌م|برنامه‌ام|برنامه ام|برنامهٔ من|برنامه من).{0,35}(?:بذار|بزار|بگذار(?:ید)?|قرار بده(?:ید)?|بنداز|ثبت کن|اضافه کن)|(?:بذار|بزار|بگذار(?:ید)?|قرار بده(?:ید)?|بنداز|ثبت کن|اضافه کن).{0,35}(?:تقویم|برنامه|برنامم|برنامه‌م|برنامه‌ام|برنامه ام|برنامهٔ من|برنامه من)|(?:جلسه|رویداد|قرار).{0,45}(?:بساز|درست کن|ثبت کن|ایجاد کن|اضافه کن|بذار|بزار|بگذار(?:ید)?)|(?:بساز|درست کن|ثبت کن|ایجاد کن|اضافه کن).{0,35}(?:جلسه|رویداد|قرار)|(?:زمان.?بندی|برنامه ?ریزی).{0,35}(?:تسک|وظیفه|کار)|(?:تسک|وظیفه|کار).{0,35}(?:زمان.?بندی|برنامه ?ریزی)|(?:زمان|وقت|بازه).{0,35}(?:مطالعه|کار|تمرکز|ورزش|استراحت).{0,25}(?:بذار|بزار|بگذار(?:ید)?|قرار بده(?:ید)?|ثبت کن|اضافه کن)|(?:مطالعه|کار|تمرکز|ورزش|استراحت).{0,35}(?:از\s*)?(?:ساعت|زمان).{0,25}(?:بذار|بزار|بگذار(?:ید)?|قرار بده(?:ید)?|ثبت کن|اضافه کن)|(?:بذار|بزار|بگذار(?:ید)?|قرار بده(?:ید)?).{0,35}(?:زمان|وقت|بازه)\s*(?:مطالعه|کار|تمرکز|ورزش|استراحت)|(?:امروز|فردا).{0,35}(?:مطالعه|کار|تمرکز|ورزش|استراحت).{0,20}(?:بذار|بزار|بگذار(?:ید)?|قرار بده(?:ید)?|ثبت کن|اضافه کن)|(?:تسک|وظیفه|کار)[^.!؟?]{0,40}(?:بذار|بزار|بگذار|بساز|درست کن|ثبت کن)[^.!؟?]{0,40}(?:مطالعه|ورزش|تمرکز|استراحت|کار عمیق))/iu;
const CALENDAR_BLOCK_MOVE_CUE = /(?:\b(?:move|reschedule|shift|change|update)\b.{0,55}\b(?:calendar|event|block|it|this|that)\b|\b(?:move|reschedule|shift)\s+(?:it|this|that)\b|از\s*(?:توی\s*)?تقویم.{0,45}(?:حذف|پاک|بردار|لغو).{0,35}(?:بذار|بزار|بگذار|منتقل|جابه)|(?:منتقل کن|جابه.?جا کن|ببرش?|تغییر بده|ویرایش کن).{0,45}(?:تقویم|فردا|پس\s*فردا|رویداد|قرار|20\d{2}-\d{2}-\d{2})|(?:بذار|بزار|بگذار)(?:ش|ش\s*رو|شون).{0,15}(?:برای|به)\s*(?:پس\s*فردا|فردا|امروز|20\d{2}-\d{2}-\d{2})|(?:برای|به)\s*(?:پس\s*فردا|فردا|امروز|20\d{2}-\d{2}-\d{2}).{0,12}(?:بذار|بزار|بگذار)(?:ش|ش\s*رو|شون))/iu;
const CALENDAR_BLOCK_TITLE_UPDATE_CUE = /(?:\b(?:rename|retitle)\b.{0,65}\b(?:calendar\s+)?(?:event|class|lesson|block|it|this|that)\b|\b(?:change|update)\b.{0,30}\b(?:the\s+)?(?:title|name)\b.{0,50}\b(?:calendar|event|class|lesson|block|it|this|that)\b|\b(?:event|class|lesson|calendar\s+block)\b.{0,35}\b(?:title|name)\b.{0,30}\b(?:to|as)\b|(?:عنوان|اسم)\s*(?:رویداد|جلسه|کلاس|برنامه|بلوک|این|آن|اون).{0,45}(?:تغییر|عوض|اصلاح)|(?:تغییر|عوض|اصلاح)\s*(?:عنوان|اسم).{0,45}(?:رویداد|جلسه|کلاس|برنامه|بلوک|این|آن|اون))/iu;
const CALENDAR_BLOCK_DELETE_CUE = /(?:\b(?:delete|remove|cancel)\b.{0,45}\b(?:from|off)\s+(?:the|my)\s+calendar\b|\b(?:delete|remove|cancel)\s+(?:it|this|that)\b.{0,35}\bcalendar\b|از\s*(?:توی\s*)?تقویم.{0,35}(?:حذف|پاک|بردار|لغو)|(?:رویداد|برنامه|بلوک).{0,35}(?:از\s*)?تقویم.{0,25}(?:حذف|پاک|بردار))/iu;

const EXACT_CALENDAR_TIME_CUE = /(?:\b(?:at|from)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b|ساعت\s*\d{1,2}(?::\d{2})?|\d{1,2}\s*(?:تا|الی|-)\s*\d{1,2}(?::\d{2})?)/iu;
const EXACT_CALENDAR_RANGE_CUE = /(?:\bfrom\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+to\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b|\d{1,2}(?::\d{2})?\s*(?:تا|الی|-)\s*\d{1,2}(?::\d{2})?)/iu;
const EXPLICIT_NO_WRITE_CUE = /(?:\b(?:do not|don't|never)\b.{0,35}\b(?:change|apply|save|persist|commit|create|update|delete|remove|move|reschedule|schedule)\b|\bwithout\s+(?:applying|saving|committing|creating|updating|deleting|changing|rescheduling)\b|(?:چیزی|هیچی|هیچ چیز).{0,18}(?:تغییر|ثبت|ذخیره|اعمال|ایجاد|حذف).{0,12}(?:نکن|نده)|(?:تغییر|ثبت|ذخیره|اعمال|ایجاد|حذف|جابه.?جا|زمان.?بندی|برنامه.?ریزی).{0,18}(?:نکن|نده|نکنید|ندهید)|(?:فقط پیشنهاد بده|فقط بررسی کن).{0,30}(?:ثبت نکن|اعمال نکن|تغییر نده))/iu;
const READ_ONLY_CHAT_TOOLS = new Set([
  "get_my_work_next_actions", "get_my_work_calendar", "list_my_work_tasks", "list_tasks",
  "get_calendar", "list_goals", "goal_intelligence", "get_progress", "list_projects",
  "get_project_timeline", "list_routines", "get_focus_insights", "get_team_analytics",
  "list_workspace_members", "search_workspace", "search_documents",
]);

/** True when a 1–12 clock range has no AM/PM or Persian day-part marker. */
export function hasAmbiguousClockRange(text: string): boolean {
  const normalized = normalizeDialogueText(text);
  const hasTimeContext = /(?:\b(?:at|from|time|schedule|calendar|today|tomorrow|tonight)\b|ساعت|زمان|وقت|تقویم|امروز|فردا|پس\s*فردا)/iu.test(normalized)
    || /\b20\d{2}-\d{2}-\d{2}\b/u.test(normalized);
  if (!hasTimeContext) return false;
  const value = normalized.replace(/\b20\d{2}-\d{2}-\d{2}\b/gu, " ");
  if (/(?:\b(?:am|pm|morning|afternoon|evening|night)\b|صبح|بامداد|ظهر|بعد\s*از\s*ظهر|عصر|شب)/iu.test(value)) return false;
  const match = value.match(/(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(?:to|until|تا|الی|[-–—])\s*(\d{1,2})(?::(\d{2}))?(?!\d)/iu);
  if (!match) return false;
  // A full HH:MM–HH:MM range is treated as explicit 24-hour notation;
  // bare hour ranges such as "9 to 10" still need a day-part.
  if (match[2] && match[4]) return false;
  const startHour = Number(match[1]);
  const endHour = Number(match[3]);
  return startHour >= 1 && startHour <= 12 && endHour >= 1 && endHour <= 12;
}

/** Later 6–11 ranges paired with «ظهر» need clarification; early-afternoon 1–5 ranges are supported. */
export function hasConflictingNoonRange(text: string): boolean {
  const normalized = normalizeDialogueText(text);
  // "بعد از ظهر" contains the token "ظهر", but it means afternoon, not noon.
  // Remove the complete afternoon phrase before checking for an actual noon marker.
  const withoutAfternoon = normalized.replace(/بعد\s*از\s*ظهر|بعدازظهر/giu, " ");
  // Match ظهر as a standalone day-part only. Substring matching can mistake
  // compound spellings such as بعدازظهر for noon and block a valid PM range.
  if (!/(?:\bnoon\b|(?:^|[\s،,؛])ظهر(?=$|[\s،,؛]))/iu.test(withoutAfternoon)) return false;
  const ranges = [...normalized.matchAll(/(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(?:to|until|تا|الی|[-–—])\s*(\d{1,2})(?::(\d{2}))?(?!\d)/giu)];
  const match = ranges.at(-1);
  if (!match) return false;
  if (match[2] && match[4]) return false;
  const startHour = Number(match[1]);
  const endHour = Number(match[3]);
  // Persian «ظهر» is commonly used for early-afternoon hours (1–5 PM),
  // which parseCalendarWindow normalizes to 13:00–17:59. Later ranges are
  // not safely inferable from a noon label and need a clarification.
  return (startHour >= 6 && startHour <= 11) || (endHour >= 6 && endHour <= 11);
}
const CALENDAR_DATE_CUE = /(?:\b20\d{2}-\d{2}-\d{2}\b|\b(?:today|tomorrow)\b|امروز|فردا|پس\s*فردا|دوشنبه|سه.?شنبه|چهارشنبه|پنجشنبه|جمعه|شنبه|یکشنبه)/iu;
const TASK_DELETE_CUE = /(?:\b(?:delete|remove)\s+(?:(?:the|my|this|that)\s+)?tasks?\b|\b(?:delete|remove)\s+(?:the\s+)?(?:first|second|third|last)\s+one\b|\b(?:delete|remove)\s+(?:it|that one|this one)\b|(?:تسک|وظیفه|کار)[^.!؟?]{0,35}(?:حذف\s*کن|پاک\s*کن|بردار)|(?:حذف\s*کن|پاک\s*کن|بردار)[^.!؟?]{0,35}(?:تسک|وظیفه|کار|اولی|دومی|سومی|همونو|اینو|اونو))/iu;
const TASK_COMPLETE_CUE = /(?:\b(?:complete|finish)\s+(?:(?:the|my|this|that)\s+)?tasks?\b|\bmark\s+(?:(?:the|my|this|that)\s+)?tasks?\b.{0,80}\b(?:done|complete|completed)\b|\bmark\s+(?:the\s+)?(?:first|second|third|last)\s+one\s+(?:as\s+)?done\b|(?:تسک|وظیفه|کار)[^.!؟?]{0,35}(?:تکمیل\s*کن|کامل\s*کن|انجام\s*شده|تموم\s*شده)|(?:تکمیل\s*کن|کامل\s*کن|انجام\s*شده|تموم\s*شده)[^.!؟?]{0,35}(?:تسک|وظیفه|کار|اولی|دومی|سومی|همونو|اینو|اونو))/iu;
const TASK_UPDATE_CUE = /(?:\b(?:move|reschedule|change|update|edit|rename|assign|set)\b.{0,55}\b(?:task|tasks|it|this|that|first|second|third|last|one|due date|deadline|owner|assignee)\b|\b(?:move|change|update|edit|reschedule)\s+(?:it|this|that|the\s+(?:first|second|third|last)\s+one)\b|(?:تسک|وظیفه|کار)[^.!؟?]{0,45}(?:منتقل کن|تغییر بده|ویرایش کن|جابه.?جا کن|واگذار کن|مسئول کن)|(?:منتقل کن|تغییر بده|ویرایش کن|جابه.?جا کن|واگذار کن|مسئول کن)[^.!؟?]{0,45}(?:تسک|وظیفه|کار|اولی|دومی|سومی|همونو|اینو|اونو))/iu;
const DETAIL_CUE = /(?:\b(?:in detail|detailed|thoroughly|step by step|with examples|comprehensive)\b|با جزئیات|مفصل|کامل توضیح بده|مرحله به مرحله|قدم به قدم|با مثال)/iu;
const SHORT_CUE = /(?:\b(?:briefly|brief|short answer|quick answer|tl;?dr)\b|خلاصه|کوتاه|مختصر|سریع بگو)/iu;

/** Advisory work recommendations should read the user's plans, never expose write tools. */
function isRecommendationRequest(text: string): boolean {
  const normalized = normalizeDialogueText(text);
  // A modal question about what could be deferred is advice, not permission to
  // mutate a task or schedule. This must outrank the broad Persian «بنداز» cue.
  if (/(?:چی\s*رو|کدوم\s+(?:کار|تسک)\s*رو).{0,35}(?:می\s*تونم|می\s*توانم).{0,25}(?:به\s*فردا|فردا).{0,12}بنداز/u.test(normalized)) return true;
  if (/(?:اولویت امروز.{0,20}چی بذارم|چی از همه مهم.?تره|کار بعدی.{0,25}(?:بهتره|باید)|امروز روی چی تمرکز کنم)/u.test(normalized)) return true;
  return RECOMMENDATION_CUE.test(normalized)
    && !EXPLICIT_CHANGE_COMMAND.test(normalized)
    && !PERSIAN_CHANGE_COMMAND.test(normalized)
    && !CREATE_TASK_CUE.test(normalized);
}

const CORE_PLANNING_TOOLS = ["list_my_work_tasks", "list_goals"] as const;

/**
 * Build routing text from user turns only. Assistant prose is not an intent
 * signal: it can contain tool names or suggestions that the user never asked for.
 * For genuine follow-ups, retain the relevant request and any answers in an active clarification chain.
 */
function assistantMessageLooksLikeQuestion(content: string): boolean {
  const value = content.trim();
  return /[؟?]\s*$/.test(value)
    || /(?:what title|what should i call|which task|what time|when should|how long|tell me (?:the )?(?:date|time|title)|please (?:provide|specify) (?:the )?(?:date|time|title)|چه عنوانی|عنوان تسک|عنوانش چی|کدام تسک|چه ساعتی|چه زمانی|(?:عنوان|اسم|تاریخ|روز|بازه|زمان|ساعت|شروع|پایان).{0,45}(?:دقیق\s*)?(?:بگو|مشخص کن|اعلام کن)|(?:بازه|زمان|ساعت).{0,45}(?:را|رو)\s*(?:دقیق\s*)?(?:بگو|مشخص کن))/iu.test(value);
}

export function buildIntentContextText(messages: ChatMessage[], frame: DialogueFrame): string {
  const userMessages = messages.filter((message) => message.role === "user");
  const latest = userMessages.at(-1)?.content ?? "";
  if (!frame.referencesPreviousContext || frame.turnKind === "new_topic") return latest;

  // Keep the original request and each answer while the assistant is collecting
  // missing fields. A two-user-turn window loses the original command after a
  // second clarification question (for example: title, then date).
  if (frame.assistantAskedQuestion) {
    const collected = [latest];
    for (let index = messages.length - 2; index >= 0; index -= 1) {
      const message = messages[index];
      if (!message) continue;
      if (message.role === "assistant") {
        if (assistantMessageLooksLikeQuestion(message.content)) continue;
        break;
      }
      collected.push(message.content);
      if (collected.length >= 6) break;
    }
    return collected.reverse().join("\n");
  }

  const previous = userMessages.at(-2)?.content;
  return previous ? `${previous}\n${latest}` : latest;
}

/** Drop old-topic history from the model payload after an explicit topic switch. */
export function selectModelHistory(messages: ChatMessage[], frame: DialogueFrame): ChatMessage[] {
  return frame.turnKind === "new_topic" ? messages.slice(-1) : messages;
}

function semanticRouteToChatIntent(frame: SemanticIntentFrame): ChatContextIntent | undefined {
  if (frame.confidence < 0.66 || frame.instructional || frame.route === "general_assistance") return undefined;
  return frame.route;
}

function semanticToolNames(intent: ChatContextIntent, text: string): string[] {
  const frame = classifySemanticIntent(text);
  if (frame.confidence < 0.66 || frame.instructional || frame.route !== intent) return [];
  const domains = new Set(frame.domains);
  const names = new Set<string>();
  const personal = MY_WORK_CUE.test(text) || PERSONAL_ACTIVITY_CUE.test(text);
  const exactTime = EXACT_CALENDAR_TIME_CUE.test(text) || EXACT_CALENDAR_RANGE_CUE.test(text);
  const existingTaskCalendarAttachment = domains.has("calendar") && /(?:\b(?:this|that|existing|same|the)\s+task\b|(?:این|همین|اون|آن)\s+تسک)/iu.test(text);
  const calendarMove = (CALENDAR_BLOCK_MOVE_CUE.test(text) || CALENDAR_BLOCK_TITLE_UPDATE_CUE.test(text)) && (!TASK_CUE.test(text) || CALENDAR_CUE.test(text));
  const calendarDelete = CALENDAR_BLOCK_DELETE_CUE.test(text) && !calendarMove;
  const recurringPersonalScheduleRequest = RECURRENCE_CUE.test(text) && PERSONAL_ACTIVITY_CUE.test(text)
    && (CALENDAR_WRITE_CUE.test(text) || SCHEDULE_CUE.test(text));
  const explicitTaskCreation = CREATE_TASK_CUE.test(text) || GENERIC_TASK_CREATE_CUE.test(text);

  if (domains.has("task")) {
    if ((frame.action === "create" || GENERIC_TASK_CREATE_CUE.test(text)) && !existingTaskCalendarAttachment && !recurringPersonalScheduleRequest) names.add("create_task");
    if (["inspect", "analyze"].includes(frame.action)) names.add(personal ? "list_my_work_tasks" : "list_tasks");
    if (frame.action === "reschedule" && domains.has("calendar") && !calendarMove && !calendarDelete) {
      names.add("list_my_work_tasks");
      names.add("get_my_work_calendar");
      names.add("propose_reschedule");
    } else if (frame.action === "reschedule" && domains.has("task") && !calendarMove && !calendarDelete) {
      if (RESCHEDULE_CUE.test(text)) {
        names.add("list_my_work_tasks");
        names.add("propose_reschedule");
      } else {
        names.add(personal ? "list_my_work_tasks" : "list_tasks");
        names.add("update_task");
      }
    }
  }
  if (domains.has("calendar")) {
    if (calendarMove || calendarDelete) {
      names.add("get_my_work_calendar");
      names.add(calendarMove ? "update_calendar_block" : "delete_calendar_block");
    } else if (!recurringPersonalScheduleRequest && (!explicitTaskCreation || existingTaskCalendarAttachment)) {
      // A new task+calendar request is one create_task action with calendarBlock;
      // an explicitly referenced existing task instead uses the unified My Work calendar path.
      const personalCalendar = personal || PERSONAL_ACTIVITY_CUE.test(text) || existingTaskCalendarAttachment;
      names.add(personalCalendar ? "get_my_work_calendar" : "get_calendar");
      if (frame.action === "schedule" || frame.action === "create") {
        if (exactTime || CALENDAR_WRITE_CUE.test(text)) names.add("commit_schedule");
        else if (domains.has("task")) names.add("propose_schedule");
      }
    }
  }
  if (domains.has("goal")) {
    if (frame.action === "plan") names.add("propose_goal_plan");
    else if (["inspect", "analyze"].includes(frame.action)) names.add("list_goals");
    if (frame.action === "analyze") names.add("goal_intelligence");
  }
  if (domains.has("project")) {
    if (["inspect", "analyze"].includes(frame.action)) names.add("list_projects");
    if (["inspect", "analyze"].includes(frame.action) && PROJECT_TIMELINE_CUE.test(text)) names.add("get_project_timeline");
  }
  if (domains.has("team") && ["inspect", "analyze", "plan"].includes(frame.action)) names.add("get_team_analytics");
  if (domains.has("document")) names.add(frame.action === "create" ? "create_document" : "search_documents");
  if (domains.has("routine") && !recurringPersonalScheduleRequest) {
    if (frame.action === "create") names.add("create_routine");
    else if (frame.action === "update" || frame.action === "reschedule") { names.add("list_routines"); names.add("update_routine"); }
    else if (frame.action === "delete") { names.add("list_routines"); names.add("delete_routine"); }
    else names.add("list_routines");
  }
  if (recurringPersonalScheduleRequest) names.add("create_routine");
  if (GENERIC_TASK_CREATE_CUE.test(text) && !existingTaskCalendarAttachment && !recurringPersonalScheduleRequest) names.add("create_task");
  if (domains.has("focus")) names.add("get_focus_insights");

  // A compound task+calendar request needs both phases available. The chat
  // executor still runs writes through the existing approval workflow.
  if (!recurringPersonalScheduleRequest && domains.has("task") && domains.has("calendar") && frame.explicitMutation && !calendarMove && !calendarDelete && (!explicitTaskCreation || existingTaskCalendarAttachment)) {
    names.add("list_my_work_tasks");
    names.add("get_my_work_calendar");
    if (exactTime || CALENDAR_WRITE_CUE.test(text)) names.add("commit_schedule");
    else names.add("propose_schedule");
  }
  return [...names];
}

function mergeSemanticTools(names: string[], intent: ChatContextIntent, text: string): string[] {
  const merged = new Set(names);
  for (const name of semanticToolNames(intent, text)) merged.add(name);
  return [...merged];
}

function explicitScheduleDirectiveRoute(text: string): ChatContextIntent {
  const semantic = classifySemanticIntent(text);
  return semantic.action === "schedule" && semantic.operation === "write" && semantic.domains.includes("task")
    ? "workspace_change" : "planning";
}

function isExplicitRescheduleCommand(text: string): boolean {
  const normalized = normalizeDialogueText(text);
  const directReplanVerb = /(?:\b(?:replan|reschedule|reorganize|rearrange|reset)\b|(?:دوباره|مجدد|از\s*نو).{0,25}(?:برنامه|چین|زمان.?بندی))/iu.test(normalized);
  const advisoryRecovery = /(?:\bhelp\s+me\b.{0,40}\bcatch\s+up\b|\brebuild\b.{0,30}\b(?:schedule|plan)\b.{0,30}\b(?:missed|overdue|unfinished)\b)/iu.test(normalized);
  return isExplicitRescheduleDirective(text)
    && !HYPOTHETICAL_OPERATION_CUE.test(normalized)
    && (directReplanVerb || !advisoryRecovery);
}

function classifyStandalone(message: ChatMessage): ChatContextIntent {
  const utterance = analyzeUserUtterance(message.content);
  if (["metalinguistic", "hypothetical", "negated"].includes(utterance.mode)) return "general_assistance";
  if (utterance.mode === "advice") return utterance.asksPersonalData ? "workspace_insight" : "general_assistance";
  if (isPersonalScheduleRead(message.content)) return "workspace_insight";
  if (isInstructionalQuestion(message.content)) return "general_assistance";
  if (GOAL_OVERVIEW_QUERY_CUE.test(message.content)) return "workspace_insight";
  if (HYPOTHETICAL_OPERATION_CUE.test(message.content)) return "general_assistance";
  if (APPLY_PROPOSED_PLAN_CUE.test(message.content) && !EXPLICIT_NO_WRITE_CUE.test(message.content)) return "workspace_change";
  if (isExplicitRescheduleCommand(message.content)) return "workspace_change";
  if (RESCHEDULE_CUE.test(message.content) && TASK_CUE.test(message.content) && /\brebuild.{0,20}schedule\b/iu.test(message.content)) return "workspace_insight";
  if (CALENDAR_BLOCK_TITLE_UPDATE_CUE.test(message.content)) return "workspace_change";
  if ((EXPLICIT_PLAN_PROPOSAL_CUE.test(message.content) || (SCHEDULE_PROPOSAL_CUE.test(message.content) && SCHEDULE_CUE.test(message.content)))
    && !CALENDAR_WRITE_CUE.test(message.content) && !CREATE_TASK_CUE.test(message.content)) return "planning";
  if (ADVISORY_RESCHEDULE_CUE.test(message.content)) return "workspace_insight";
  if (isRecommendationRequest(message.content)) return "workspace_insight";
  if (RESCHEDULE_CUE.test(message.content) && TASK_CUE.test(message.content)
    && !/(?:help me catch up|catch up on|rebuild.{0,20}schedule)/iu.test(message.content)) return "workspace_change";
  const frame = buildDialogueFrame([{ role: message.role, content: message.content }]);
  if (frame.turnKind === "new_topic") return "general_assistance";
  if (frame.intentHint !== "follow_up" && frame.intentHint !== "general_assistance") return frame.intentHint;
  const semanticRoute = semanticRouteToChatIntent(classifySemanticIntent(message.content));
  if (semanticRoute) return semanticRoute;

  const normalized = normalizeDialogueText(message.content);
  const namesWorkspaceData = TASK_CUE.test(normalized) || CREATE_TASK_CUE.test(normalized) || GOAL_CUE.test(normalized) ||
    PROJECT_CUE.test(normalized) || DOCUMENT_CUE.test(normalized) || ANALYTICS_CUE.test(normalized) || MEMBER_CUE.test(normalized) || ROUTINE_CUE.test(normalized) ||
    CALENDAR_CUE.test(normalized) || CALENDAR_WRITE_CUE.test(normalized) || PERSONAL_AGENDA_QUERY_CUE.test(normalized) || FOCUS_CUE.test(normalized);
  if (GOAL_PLAN_CUE.test(normalized)) return "planning";
  if (CALENDAR_WRITE_CUE.test(normalized)) return "workspace_change";
  if (CLASS_SCHEDULE_CUE.test(normalized) && (MY_WORK_CUE.test(normalized) || PERSONAL_CLASS_QUERY_CUE.test(normalized))) return "workspace_insight";
  if (GOAL_INTELLIGENCE_CUE.test(normalized) || PROJECT_TIMELINE_CUE.test(normalized) || ANALYTICS_CUE.test(normalized)) return "workspace_insight";
  if (PERSIAN_PLANNING_CUE.test(normalized)) return "planning";
  if (isExplicitSchedulePlanDirective(message.content)) return explicitScheduleDirectiveRoute(message.content);
  if (namesWorkspaceData && (EXPLICIT_CHANGE_COMMAND.test(normalized) || PERSIAN_CHANGE_COMMAND.test(normalized) || CREATE_TASK_CUE.test(normalized))) {
    return "workspace_change";
  }
  if (SEARCH_CUE.test(normalized)) return "workspace_insight";
  if ((namesWorkspaceData && PERSONAL_CUE.test(normalized)) || PRIORITY_CUE.test(normalized) || CAPACITY_CUE.test(normalized)) {
    return "workspace_insight";
  }
  return "general_assistance";
}

/**
 * Resolve short replies against the last meaningful user request. This keeps
 * answers such as "three hours" attached to a planning flow without loading
 * workspace data for unrelated follow-up questions such as "why?".
 */
export function resolveChatContextIntent(messages: ChatMessage[], frame: DialogueFrame): ChatContextIntent {
  const latest = messages.at(-1)?.content ?? "";
  const utterance = analyzeUserUtterance(latest);
  if (utterance.mode === "metalinguistic" || utterance.mode === "hypothetical") return "general_assistance";
  if (utterance.mode === "negated") {
    // A "do not save/apply" clause narrows the write scope of the current turn;
    // it does not turn an explicit plan-proposal or agenda request into small
    // talk. Tool selection still filters the result down to read-only schemas.
    if (EXPLICIT_PLAN_PROPOSAL_CUE.test(latest) || (SCHEDULE_PROPOSAL_CUE.test(latest) && SCHEDULE_CUE.test(latest))) return "planning";
    if (DIRECT_AGENDA_REQUEST_CUE.test(latest) || isPersonalScheduleRead(latest)) return "workspace_insight";
    return "general_assistance";
  }
  if (utterance.mode === "advice") {
    const previousUserRequest = messages.slice(0, -1).reverse().find((message) => message.role === "user")?.content ?? "";
    const continuesPersonalRecommendation = frame.referencesPreviousContext && isRecommendationRequest(previousUserRequest);
    // An advisory question about the user's own calendar cannot be answered
    // without reading that data: "Should I reschedule my meetings?" is an
    // insight request, while how-to advice stays general assistance.
    const advisoryAboutOwnCalendar = (ADVISORY_RESCHEDULE_CUE.test(latest) || PERSONAL_AGENDA_QUERY_CUE.test(normalizeDialogueText(latest)))
      && (CALENDAR_CUE.test(latest) || MY_WORK_CUE.test(latest) || isPersonalScheduleRead(latest));
    return utterance.asksPersonalData || continuesPersonalRecommendation || advisoryAboutOwnCalendar
      ? "workspace_insight"
      : "general_assistance";
  }
  if (isPersonalScheduleRead(latest)) return "workspace_insight";
  if (utterance.mode === "command" && isExplicitSchedulePlanDirective(latest)) return explicitScheduleDirectiveRoute(latest);
  // Instructions take precedence over broad agenda/workspace cues (e.g. "how
  // do I create work in the app?"). Guidance must not trigger data retrieval.
  if (isInstructionalQuestion(latest)) return "general_assistance";
  if (GOAL_OVERVIEW_QUERY_CUE.test(latest)) return "workspace_insight";
  if (HYPOTHETICAL_OPERATION_CUE.test(latest)) return "general_assistance";
  if (APPLY_PROPOSED_PLAN_CUE.test(latest) && !EXPLICIT_NO_WRITE_CUE.test(latest)) return "workspace_change";
  if (RESCHEDULE_CUE.test(latest) && TASK_CUE.test(latest) && /\brebuild.{0,20}schedule\b/iu.test(latest)) return "workspace_insight";
  if (isFlexibleCalendarPlacementRequest(latest)) return "workspace_change";
  if (isExplicitCalendarRequest(latest) && !CREATE_TASK_CUE.test(normalizeDialogueText(latest))
    && ["write", "mixed"].includes(classifySemanticIntent(latest).operation)) return "workspace_change";
  // Explicit imperative recovery requests are mutations of scheduling intent,
  // even when advice heuristics also recognize words such as "missed".
  if (isExplicitRescheduleCommand(latest)) return "workspace_change";
  if (DIRECT_AGENDA_REQUEST_CUE.test(latest) || AVAILABILITY_QUERY_CUE.test(latest)) return "workspace_insight";
  if ((EXPLICIT_PLAN_PROPOSAL_CUE.test(latest) || (SCHEDULE_PROPOSAL_CUE.test(latest) && SCHEDULE_CUE.test(latest)))
    && !CALENDAR_WRITE_CUE.test(latest) && !CREATE_TASK_CUE.test(latest)) return "planning";
  if (ADVISORY_RESCHEDULE_CUE.test(latest)) return "workspace_insight";
  // Explicit personal-agenda questions must still read workspace data when
  // phrased as a new topic (or with an opener such as «ببین»). The new-topic
  // guard below is only meant to prevent inheriting unrelated prior context.
  if (PERSONAL_AGENDA_QUERY_CUE.test(normalizeDialogueText(latest))) return "workspace_insight";
  if (frame.turnKind === "new_topic") return "general_assistance";

  if (isRecommendationRequest(latest)) return "workspace_insight";
  // Asking for help to rebuild missed work is an advisory recovery plan. Keep
  // it read/proposal-scoped; the reschedule proposal tool itself never commits
  // calendar changes without the separate approval action.
  if (RESCHEDULE_CUE.test(latest) && TASK_CUE.test(latest)
    && /\brebuild.{0,20}schedule\b/iu.test(latest)) return "workspace_insight";
  if (RESCHEDULE_CUE.test(latest) && TASK_CUE.test(latest)
    && !/(?:help me catch up|catch up on)/iu.test(latest)) return "workspace_change";
  if (CALENDAR_BLOCK_TITLE_UPDATE_CUE.test(latest)) return "workspace_change";
  if (SCHEDULE_PROPOSAL_CUE.test(latest) && SCHEDULE_CUE.test(latest)
    && !CALENDAR_WRITE_CUE.test(latest) && !CREATE_TASK_CUE.test(latest)) return "planning";
  if (frame.intentHint !== "follow_up" && frame.intentHint !== "general_assistance") {
    return frame.intentHint;
  }
  const normalized = normalizeDialogueText(latest);
  if (CLASS_SCHEDULE_CUE.test(normalized) && (MY_WORK_CUE.test(normalized) || PERSONAL_CLASS_QUERY_CUE.test(normalized))) return "workspace_insight";
  const latestSemanticRoute = semanticRouteToChatIntent(classifySemanticIntent(latest));
  const contextualAnswer = frame.turnKind === "short_reply" && frame.assistantAskedQuestion && frame.referencesPreviousContext;
  if (latestSemanticRoute && !contextualAnswer) return latestSemanticRoute;
  if (GOAL_PLAN_CUE.test(normalized)) return "planning";
  if (CALENDAR_WRITE_CUE.test(normalized)) return "workspace_change";
  if (CLASS_SCHEDULE_CUE.test(normalized) && (MY_WORK_CUE.test(normalized) || PERSONAL_CLASS_QUERY_CUE.test(normalized))) return "workspace_insight";
  if (GOAL_INTELLIGENCE_CUE.test(normalized) || PROJECT_TIMELINE_CUE.test(normalized) || ANALYTICS_CUE.test(normalized)) return "workspace_insight";
  const routingContext = normalizeDialogueText(buildIntentContextText(messages, frame));
  const namesWorkspaceData =
    TASK_CUE.test(routingContext) || CREATE_TASK_CUE.test(routingContext) || GOAL_CUE.test(routingContext) || PROJECT_CUE.test(routingContext) ||
    DOCUMENT_CUE.test(routingContext) || ANALYTICS_CUE.test(routingContext) || SEARCH_CUE.test(routingContext) || MEMBER_CUE.test(routingContext) ||
    ROUTINE_CUE.test(routingContext) || CALENDAR_CUE.test(routingContext) || CALENDAR_WRITE_CUE.test(routingContext) || FOCUS_CUE.test(routingContext);
  if (PERSIAN_PLANNING_CUE.test(normalized)) return "planning";
  if (isExplicitSchedulePlanDirective(latest)) return explicitScheduleDirectiveRoute(latest);
  // A short follow-up such as “mark the second one done” inherits the entity
  // from the previous user request, but the action verb must come from the
  // current user turn. Assistant suggestions never authorize a write.
  if (namesWorkspaceData && (EXPLICIT_CHANGE_COMMAND.test(normalized) || PERSIAN_CHANGE_COMMAND.test(normalized) || CREATE_TASK_CUE.test(normalized))) {
    return "workspace_change";
  }
  // A short answer to a clarification question (for example, «شب» after
  // asking AM/PM) inherits the pending request before generic words such as
  // «today» or «my» can accidentally turn it into a read-only insight query.
  if (frame.assistantAskedQuestion && frame.referencesPreviousContext) {
    for (const message of messages.slice(0, -1).reverse()) {
      if (message.role !== "user") continue;
      const priorIntent = classifyStandalone(message);
      if (priorIntent !== "general_assistance") return priorIntent;
    }
  }
  if (SEARCH_CUE.test(normalized) || SEARCH_CUE.test(routingContext)) return "workspace_insight";
  if ((namesWorkspaceData && PERSONAL_CUE.test(routingContext)) || PRIORITY_CUE.test(normalized) || CAPACITY_CUE.test(normalized)) {
    return "workspace_insight";
  }

  if (frame.intentHint === "follow_up" || frame.referencesPreviousContext) {
    for (const message of messages.slice(0, -1).reverse()) {
      if (message.role !== "user") continue;
      const priorIntent = classifyStandalone(message);
      if (priorIntent !== "general_assistance") return priorIntent;
    }
  }

  return "general_assistance";
}

export function shouldLoadSituation(intent: ChatContextIntent, text: string): boolean {
  // A personal recommendation needs today's workload and capacity, even when
  // the user does not explicitly mention the calendar or available hours.
  return intent === "planning"
    || (intent !== "general_assistance" && isRecommendationRequest(text))
    || (intent !== "general_assistance" && CAPACITY_CUE.test(text) && !FOCUS_CUE.test(text));
}

export function shouldLoadMemories(intent: ChatContextIntent, text: string): boolean {
  return intent === "planning" || isRecommendationRequest(text) || MEMORY_CUE.test(text);
}

export function shouldLoadDecisionBriefing(_intent: ChatContextIntent, text: string): boolean {
  // Advisory recommendations use the unified planner tool instead of a smaller
  // selected-workspace ranking snapshot. Keep this briefing for other explicit priorities.
  return PRIORITY_CUE.test(text) && !isRecommendationRequest(text);
}

/** Select only the schemas that match the current request; write tools are opt-in per intent. */
function selectChatToolNamesInternal(intent: ChatContextIntent, text: string): string[] {
  if (intent === "general_assistance") return [];
  if (intent === "workspace_insight" && isPersonalScheduleRead(text)) return ["get_my_work_calendar"];
  text = normalizeDialogueText(text);
  if (intent === "workspace_change" && isFlexibleCalendarPlacementRequest(text)) {
    const names = new Set<string>(["get_my_work_calendar"]);
    if (TASK_CUE.test(text) || CREATE_TASK_CUE.test(text)) {
      names.add("list_my_work_tasks");
      names.add("propose_schedule");
    }
    names.add("commit_schedule");
    return [...names];
  }
  if (intent === "workspace_change" && isExplicitCalendarRequest(text)
    && hasExplicitCalendarCommitDirective(text)
    && ["write", "mixed"].includes(classifySemanticIntent(text).operation)
    && !CREATE_TASK_CUE.test(text) && !TASK_CUE.test(text)
    && !ROUTINE_CUE.test(text) && !RECURRENCE_CUE.test(text)) {
    const selectedWorkspaceEvent = /\b(?:team|client|project)\s+meetings?\b|\bmeetings?\s+with\s+(?:the\s+)?(?:team|client|project)\b/iu.test(text);
    const personal = !selectedWorkspaceEvent && (MY_WORK_CUE.test(text) || PERSONAL_ACTIVITY_CUE.test(text));
    return [personal ? "get_my_work_calendar" : "get_calendar", "commit_schedule"];
  }
  if (APPLY_PROPOSED_PLAN_CUE.test(text) && !EXPLICIT_NO_WRITE_CUE.test(text)) return ["commit_schedule"];
  if (isExplicitRescheduleCommand(text)) return ["list_my_work_tasks", "get_my_work_calendar", "propose_reschedule"];
  if (intent === "workspace_insight" && GOAL_OVERVIEW_QUERY_CUE.test(text)) return ["list_goals"];
  if (intent === "workspace_insight" && (DIRECT_AGENDA_REQUEST_CUE.test(text) || AVAILABILITY_QUERY_CUE.test(text))
    && !GOAL_CUE.test(text) && !TASK_CUE.test(text) && !PROJECT_CUE.test(text) && !DOCUMENT_CUE.test(text) && !ANALYTICS_CUE.test(text)) {
    const personal = MY_WORK_CUE.test(text)
      || /\b(?:my|i have|do i have)\b|دارم|جلسه.{0,20}دارم|(?:برنامه|تقویم)(?:(?:‌|\s*)(?:ام|م))/iu.test(text);
    return [personal ? "get_my_work_calendar" : "get_calendar"];
  }
  if (intent === "workspace_insight" && isRecommendationRequest(text)) {
    const teamScope = TEAM_SCOPE_CUE.test(text);
    const names = new Set<string>(teamScope
      ? ["list_tasks", "get_team_analytics"]
      : ["get_my_work_next_actions", "get_my_work_calendar"]);
    if (GOAL_CUE.test(text)) names.add("list_goals");
    if (GOAL_INTELLIGENCE_CUE.test(text)) names.add("goal_intelligence");
    if (PROJECT_CUE.test(text)) names.add("list_projects");
    if (ROUTINE_CUE.test(text)) names.add("list_routines");
    return [...names];
  }
  if (intent === "planning") {
    const names = new Set<string>(CORE_PLANNING_TOOLS);
    if (GOAL_PLAN_CUE.test(text)) names.add("propose_goal_plan");
    if (GOAL_INTELLIGENCE_CUE.test(text)) names.add("goal_intelligence");
    if (ROUTINE_CUE.test(text)) names.add("list_routines");
    if (SCHEDULE_CUE.test(text) || isExplicitSchedulePlanDirective(text) || (CALENDAR_CUE.test(text) && MY_WORK_CUE.test(text))) names.add("get_my_work_calendar");
    else if (CALENDAR_CUE.test(text)) names.add("get_calendar");
    if (RESCHEDULE_CUE.test(text)) names.add("propose_reschedule");
    else if (SCHEDULE_CUE.test(text) || isExplicitSchedulePlanDirective(text)) names.add("propose_schedule");
    if (PROJECT_CUE.test(text)) names.add("list_projects");
    if (PROJECT_CUE.test(text) && PROJECT_TIMELINE_CUE.test(text)) names.add("get_project_timeline");
    if (MEMBER_CUE.test(text)) names.add("list_workspace_members");
    if (FOCUS_CUE.test(text)) names.add("get_focus_insights");
    if (PROGRESS_CUE.test(text)) names.add("get_progress");
    // Planning is normally advisory. Only expose the write schema when the user
    // explicitly asks NEXORA to create tasks as part of the plan.
    if (CREATE_TASK_CUE.test(text)) names.add("create_task");
    if (EXPLICIT_PLAN_PROPOSAL_CUE.test(text)) {
      names.add(EXPLICIT_NO_WRITE_CUE.test(text) ? "get_my_work_next_actions" : "propose_schedule");
    }
    if (hasExplicitCalendarCommitDirective(text) && classifySemanticIntent(text).action === "schedule"
      && ["write", "mixed"].includes(classifySemanticIntent(text).operation) && !CREATE_TASK_CUE.test(text)) {
      names.add("commit_schedule");
      if (TASK_CUE.test(text)) {
        names.add("get_my_work_calendar");
        names.add("list_tasks");
      } else {
        names.add("get_calendar");
      }
    }
    return mergeSemanticTools([...names], intent, text);
  }

  // "کار عمیق/کار" in a personal calendar placement is not a Task entity.
  // The generic Persian noun "کار" inside CREATE_TASK_CUE must not steal
  // standalone focus/work blocks from the calendar workflow.
  const genericTaskCreation = GENERIC_TASK_CREATE_CUE.test(text);
  const standalonePersonalBlockRequest = PERSONAL_ACTIVITY_CUE.test(text)
    && CALENDAR_WRITE_CUE.test(text)
    && !TASK_CUE.test(text)
    && !genericTaskCreation;
  const tasks = !standalonePersonalBlockRequest && (TASK_CUE.test(text) || CREATE_TASK_CUE.test(text) || genericTaskCreation);
  const goals = GOAL_CUE.test(text);
  const projects = PROJECT_CUE.test(text);
  const documents = DOCUMENT_CUE.test(text);
  const analytics = ANALYTICS_CUE.test(text);
  const members = MEMBER_CUE.test(text);
  const routines = ROUTINE_CUE.test(text);
  const calendarWrite = CALENDAR_WRITE_CUE.test(text);
  const calendar = CALENDAR_CUE.test(text) || (calendarWrite && EXACT_CALENDAR_TIME_CUE.test(text));
  const calendarBlockMove = (CALENDAR_BLOCK_MOVE_CUE.test(text) || CALENDAR_BLOCK_TITLE_UPDATE_CUE.test(text)) && (!TASK_CUE.test(text) || CALENDAR_CUE.test(text));
  const calendarBlockDelete = CALENDAR_BLOCK_DELETE_CUE.test(text) && !calendarBlockMove;
  const calendarBlockMutation = calendarBlockMove || calendarBlockDelete;
  const taskRescheduleRequest = RESCHEDULE_CUE.test(text) && TASK_CUE.test(text) && !CALENDAR_CUE.test(text);
  const focus = FOCUS_CUE.test(text);
  const schedule = /(?:schedule|plan my week|weekly|daily|برنامه ریزی|برنامه‌ریزی|زمان‌بندی|زمان بندی)/iu.test(text);
  const existingTaskCalendarAttachment = calendar && /(?:\b(?:this|that|existing|same|the)\s+task\b|(?:این|همین|اون|آن)\s+تسک)/iu.test(text);
  const recurringPersonalScheduleRequest = RECURRENCE_CUE.test(text) && PERSONAL_ACTIVITY_CUE.test(text) && (CALENDAR_WRITE_CUE.test(text) || SCHEDULE_CUE.test(text));
  const taskCreateRequested = !standalonePersonalBlockRequest && !calendarBlockMutation && !recurringPersonalScheduleRequest && tasks && (CREATE_TASK_CUE.test(text) || genericTaskCreation) && !existingTaskCalendarAttachment;

  // A direct colloquial "یه کار برام درست کن" is an explicit task request.
  // Its title may contain a personal activity word (e.g. مطالعه), which must
  // not cause the semantic calendar classifier to add calendar read/write tools.
  if (intent === "workspace_change" && genericTaskCreation && !calendarBlockMutation
    && !recurringPersonalScheduleRequest && !existingTaskCalendarAttachment
    && !/(?:\bcalendar\b|تقویم)/iu.test(text)) {
    // Keep the low-cost deterministic path for ordinary colloquial task
    // creation, but do not drop the member lookup when the same request also
    // asks to assign the newly created task to a teammate. create_task accepts
    // a grounded assigneeId, so the member list is the only additional read
    // schema needed; this is not an update to an already-existing task.
    return members ? ["create_task", "list_workspace_members"] : ["create_task"];
  }

  const names = new Set<string>();
  if (calendarBlockMutation) {
    names.add("get_my_work_calendar");
    names.add(calendarBlockMove ? "update_calendar_block" : "delete_calendar_block");
  }
  if (recurringPersonalScheduleRequest) names.add("create_routine");

  if (intent === "workspace_insight") {
    if (PERSONAL_AGENDA_QUERY_CUE.test(text)) {
      names.add("list_my_work_tasks");
      names.add("get_my_work_calendar");
    }
    if (tasks && COUNT_CUE.test(text) && !TASK_PRIORITY_CUE.test(text) && MY_WORK_CUE.test(text)) names.add("list_my_work_tasks");
    else if (tasks && COUNT_CUE.test(text) && !TASK_PRIORITY_CUE.test(text)) names.add("get_progress");
    else if (tasks && MY_WORK_CUE.test(text)) names.add("list_my_work_tasks");
    else if (tasks) names.add("list_tasks");
    if (goals) {
      names.add("list_goals");
      if (GOAL_INTELLIGENCE_CUE.test(text)) names.add("goal_intelligence");
      if (GOAL_PLAN_CUE.test(text)) names.add("propose_goal_plan");
    }
    if (projects) names.add("list_projects");
    if (projects && PROJECT_TIMELINE_CUE.test(text)) names.add("get_project_timeline");
    if (documents) names.add("search_documents");
    if (analytics) names.add("get_team_analytics");
    if (SEARCH_CUE.test(text)) names.add("search_workspace");
    if (members) names.add("list_workspace_members");
    if (routines) names.add("list_routines");
    if (schedule || (calendar && (MY_WORK_CUE.test(text) || PERSONAL_CLASS_QUERY_CUE.test(text)))) names.add("get_my_work_calendar");
    else if (calendar) names.add("get_calendar");
    if (focus) names.add("get_focus_insights");
    if (PROGRESS_CUE.test(text) || (PRIORITY_CUE.test(text) && !tasks) || (COUNT_CUE.test(text) && !tasks && !goals && !projects && !members)) names.add("get_progress");
    if (RESCHEDULE_CUE.test(text) || SCHEDULE_PROPOSAL_CUE.test(text)) {
      names.add("list_my_work_tasks");
      if (RESCHEDULE_CUE.test(text)) names.add("propose_reschedule");
      else names.add("propose_schedule");
    }
    if (names.size === 0 && CAPACITY_CUE.test(text)) return [];
    if (names.size === 0) {
      names.add("get_progress");
      names.add("list_tasks");
    }
    return mergeSemanticTools([...names], intent, text);
  }

  // Workspace changes get only the relevant read tool(s) and matching
  // proposal tools. The API still validates every call and requires approval.
  if (tasks && !calendarBlockMutation) {
    const wantsCreate = taskCreateRequested;
    const wantsDelete = !calendarBlockMutation && TASK_DELETE_CUE.test(text);
    // Assignment in the same sentence as task creation belongs to create_task
    // (after member lookup), not update_task. Only an existing task can be updated.
    const wantsUpdate = !wantsCreate && !calendarBlockMutation && (!RESCHEDULE_CUE.test(text) || taskRescheduleRequest) && /(?:\b(?:update|edit|change|move|reschedule|complete|mark|assign|set)\b|due date|deadline|تغییر|ویرایش|جابه.?جا|کامل کن|تکمیل کن|تموم کن|انجام شده|واگذار|مسئول کن|علامت بزن|منتقل کن|ببر|بذارش)/iu.test(text);
    // Creating a new task needs only the create schema. Updating/deleting needs
    // a read first so the model can resolve the correct task id safely.
    const isRecoveryRequest = taskRescheduleRequest && RESCHEDULE_CUE.test(text);
    if (isRecoveryRequest) {
      names.add("list_my_work_tasks");
      names.add("propose_reschedule");
    } else if ((!wantsCreate && !recurringPersonalScheduleRequest) || wantsUpdate || wantsDelete) {
      names.add(MY_WORK_CUE.test(text) ? "list_my_work_tasks" : "list_tasks");
    }
    if (wantsUpdate && !isRecoveryRequest) names.add("update_task");
    if (wantsDelete) names.add("delete_task");
    if (wantsCreate && recurringPersonalScheduleRequest) names.add("create_routine");
    else if (wantsCreate) names.add("create_task");
    if (RECURRENCE_CUE.test(text) && !recurringPersonalScheduleRequest) names.add("create_task_recurrence");
    if (members || /(?:assign|assignee|تخصیص|مسئول|واگذار|بده به)/iu.test(text)) names.add("list_workspace_members");
  }
  if (projects) {
    const wantsCreate = /(?:add|create|make|new|اضافه|ایجاد|ثبت|بساز|درست کن)/iu.test(text);
    if (!wantsCreate) names.add("list_projects");
    if (wantsCreate) names.add("create_project");
    if (/(?:update|edit|archive|rename|change|ویرایش|تغییر|بایگانی|آرشیو)/iu.test(text)) names.add("update_project");
  }
  if (documents) {
    const wantsCreate = /(?:add|create|new|write|draft|اضافه|ایجاد|ثبت|بساز|بنویس)/iu.test(text);
    const wantsUpdate = /(?:update|edit|revise|change|ویرایش|تغییر بده|اصلاح کن)/iu.test(text);
    if (!wantsCreate || wantsUpdate) names.add("search_documents");
    if (wantsCreate) names.add("create_document");
    if (wantsUpdate) names.add("update_document");
  }
  if (goals && !taskCreateRequested) {
    if (GOAL_PLAN_CUE.test(text)) names.add("propose_goal_plan");
    else names.add("list_goals");
    if (GOAL_INTELLIGENCE_CUE.test(text)) {
      names.add("list_goals");
      names.add("goal_intelligence");
    }
    if (!GOAL_PLAN_CUE.test(text)) names.add("get_progress");
  }
  if (routines && !recurringPersonalScheduleRequest) names.add("list_routines");
  if ((calendar || schedule || (RESCHEDULE_CUE.test(text) && !taskRescheduleRequest) || calendarWrite) && !taskCreateRequested && !calendarBlockMutation && !recurringPersonalScheduleRequest) {
    const personalWorkScheduling = RESCHEDULE_CUE.test(text) || TASK_CUE.test(text);
    const personalCalendarCheck = personalWorkScheduling || PERSONAL_ACTIVITY_CUE.test(text);
    if (personalWorkScheduling) names.add("list_my_work_tasks");
    if (personalCalendarCheck) names.add("get_my_work_calendar");
    else names.add("get_calendar");
    if (CALENDAR_WRITE_CUE.test(text) && !RESCHEDULE_CUE.test(text)) {
      names.add("commit_schedule");
      if (TASK_CUE.test(text)) names.add("list_tasks");
      // When no exact date/time is stated, expose the optimizer so it can find a realistic slot.
      if (TASK_CUE.test(text) && !EXACT_CALENDAR_TIME_CUE.test(text)) names.add("propose_schedule");
    } else if (RESCHEDULE_CUE.test(text) && !taskRescheduleRequest) {
      names.add("propose_reschedule");
    } else {
      names.add("propose_schedule");
    }
  }
  if (focus) names.add("get_focus_insights");

  // Do not guess which entity/tool a vague change request refers to. Returning
  // no tools makes the assistant ask a clarifying question instead of exposing
  // broad write capabilities.
  return mergeSemanticTools([...names], intent, text);
}

/** Explicit prohibitions, hypothetical operations, and how-to questions cannot authorize draft persistence. */
/**
 * Authorization text for one chat turn. The current turn always governs
 * denials, but a clarification answer ("خرید نان", "10 صبح") carries no speech
 * act of its own: the user's own initiating request in the same chain is the
 * authorizing utterance. Assistant prose is never included, so a discussed or
 * quoted verb still cannot authorize a write.
 */
export function authorizationTextForTurn(contextText: string, currentTurnText: string): string {
  const current = analyzeUserUtterance(currentTurnText);
  const normalizedContext = normalizeDialogueText(contextText);
  const normalizedCurrent = normalizeDialogueText(currentTurnText);
  if (!normalizedContext || normalizedContext === normalizedCurrent) return currentTurnText;
  const pureFieldAnswer = current.mode === "none"
    && !blocksDraftAuthorization(currentTurnText);
  if (!pureFieldAnswer) return currentTurnText;
  // Authorize with the directive that opened the current step plus every answer
  // given since then. The whole dialogue would let an earlier, stronger verb win
  // the action/domain vote — a create sentence followed by «زمانشو تغییر بده»
  // and «۱۹ تا ۲۱» would authorize a reschedule with a create frame — while
  // dropping the answers would lose the fields the user already supplied.
  const segments = contextText.split(/\n+/u).map((segment) => segment.trim()).filter(Boolean);
  let directiveIndex = -1;
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    if (segment && analyzeUserUtterance(segment).mode === "command") {
      directiveIndex = index;
      break;
    }
  }
  if (directiveIndex < 0) return contextText;
  const chain = segments.slice(directiveIndex);
  if (!chain.some((segment) => normalizeDialogueText(segment) === normalizedCurrent)) chain.push(currentTurnText);
  return chain.join("\n");
}

export function blocksDraftAuthorization(text: string): boolean {
  const utterance = analyzeUserUtterance(text);
  return ["read", "advice", "hypothetical", "metalinguistic", "negated"].includes(utterance.mode)
    || utterance.forbiddenEffects.includes("all.write")
    || utterance.forbiddenEffects.includes("all.draft")
    || isInstructionalQuestion(normalizeDialogueText(text));
}

/** Intent may identify a write, but an explicit user prohibition always wins. */
export function filterToolNamesForCurrentUtterance(names: string[], text: string): string[] {
  const utterance = analyzeUserUtterance(text);
  if (["read", "advice", "hypothetical", "metalinguistic", "negated"].includes(utterance.mode)) {
    return names.filter((name) => READ_ONLY_CHAT_TOOLS.has(name));
  }
  // Selection is not authorization. Preserve candidate recall when the
  // speech-act parser is uncertain; the executor independently rejects writes.
  if (utterance.mode === "none") return names;
  return names.filter((name) => {
    if (name === "create_task" && isUserEffectForbidden(text, "task.create")) return false;
    if (name === "propose_schedule" && isUserEffectForbidden(text, "schedule.plan")) return false;
    if (name === "propose_reschedule" && isUserEffectForbidden(text, "schedule.replan")) return false;
    if (name === "commit_schedule" && (!hasExplicitCalendarCommitDirective(text) || isUserEffectForbidden(text, "calendar.write"))) return false;
    if (name === "propose_schedule" && isExplicitRescheduleDirective(text)) return false;
    return true;
  });
}

export function selectChatToolNames(intent: ChatContextIntent, text: string): string[] {
  const semantic = classifySemanticIntent(text);
  let names = selectChatToolNamesInternal(intent, text);
  if (intent === "workspace_change" && semantic.action === "schedule" && semantic.domains.includes("task")
    && isExplicitSchedulePlanDirective(text) && MY_WORK_CUE.test(normalizeDialogueText(text))) {
    names = names.filter((name) => name !== "list_tasks");
  }
  return filterToolNamesForCurrentUtterance(names, text);
}

/**
 * A title is explicit when it appears in the creation command itself, or when
 * it is supplied as a short answer after NEXORA asked for the missing title.
 * Date/time-only answers are deliberately not accepted as task titles.
 */
export function hasExplicitTaskTitle(text: string): boolean {
  const value = normalizeDialogueText(text);
  if (isInstructionalQuestion(value)) return false;
  const directTitle = /(?:\btask\s*(?:named|called|:|-)\s*\S|\bput\s+(?:(?:a|an|new)\s+)?task\s+in\s+(?:for|to)\s+\S|\b(?:create|make|add|set\s+up)\s+(?:(?:me|a|an|the|new|my)\s+){0,2}task\s+for\s+me\s+to\s+\S|(?:تسک|وظیفه|کار)\s*[:：-]\s*\S|\b(?:create|make|add|set\s+up)\s+(?:(?:me|a|an|the|new|my)\s+){0,2}task\s+(?!for\s+(?:me|myself|today|tomorrow)|to\s+(?:the\s+)?calendar|and\s+(?:assign|delegate|give|schedule|put|place|add|set)\b)\S|(?:تسک|وظیفه|کار)[^.!؟?]{0,55}(?:با\s*(?:عنوان|موضوع)|به\s*نام|به\s*اسم|اسم(?:ش)?)\s*(?!امروز(?:\s|$)|فردا(?:\s|$)|پس\s*فردا(?:\s|$)|ساعت(?:\s|$)|روز(?:\s|$)|هفته(?:\s|$)|ماه(?:\s|$))\S|(?:بساز(?:ی|ید)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?)\s+(?!برای\s+(?:امروز|فردا)|امروز(?:\s|$)|فردا(?:\s|$)|ساعت(?:\s|$))\S|(?:یه|یک)\s+(?:تسک|وظیفه|کار)\s+(?:(?:برام|واسم)\s+)?بزن(?:ی|ید)?\s+(?:برای\s+)?(?:(?:امروز|فردا|پس\s*فردا)\s+)?[\p{L}\p{N}][^.!؟?]{1,60}|(?:تسک|وظیفه|کار)\s+(?!(?:برام|واسم|برای من|جدید|تازه|برای\s+(?:امروز|فردا|پس\s*فردا)))(?:برای\s+)?(?!(?:امروز|فردا|پس\s*فردا|ساعت|روز|هفته|ماه)(?:\s|$))[\p{L}\p{N}][^.!؟?]{1,60}?\s+(?:رو|را)?\s*(?:بساز(?:ی|ید)?|درست\s+کن(?:ی|ید)?|ایجاد\s+کن(?:ی|ید)?|اضافه\s+کن(?:ی|ید)?|ثبت\s+کن(?:ی|ید)?))/iu.test(value);
  const persianTitleAfterFor = CREATE_TASK_CUE.test(value)
    && /(?:تسک|وظیفه|کار(?:ها|های)?)(?:\s+جدید)?[^.!؟?]{0,80}?برای\s+(?!امروز(?:\s|$)|فردا(?:\s|$)|پس\s*فردا(?:\s|$)|ساعت(?:\s|$))[\p{L}\p{N}][^.!؟?]{1,60}/iu.test(value);
  if (directTitle || persianTitleAfterFor) return true;

  // normalizeDialogueText intentionally collapses whitespace, so preserve the
  // original turn boundaries before normalizing each clarification answer.
  const lines = text.split(/\r?\n+/).map((line) => normalizeDialogueText(line)).filter(Boolean);
  const creationLine = lines.findIndex((line) => CREATE_TASK_CUE.test(line));
  if (creationLine < 0) return false;

  const titleReplyLooksUsable = (line: string) => {
    if (!line || line.length > 120) return false;
    const candidate = line
      .replace(/\b(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|at|from|to|until|on)\b/giu, " ")
      .replace(/(?:امروز|فردا|پس\s*فردا|امشب|صبح|ظهر|عصر|شب|شنبه|یکشنبه|دوشنبه|سه\s*شنبه|چهارشنبه|پنجشنبه|جمعه|ساعت|از|تا|الی)/gu, " ")
      .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/giu, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    if (!candidate) return false;
    if (/^(?:آره|اره|بله|باشه|حتما|حتماً|اوکی|yes|yeah|yep|sure|ok|okay|نه|خیر|no)$/iu.test(candidate)) return false;
    return /[\p{L}]{2,}/u.test(candidate);
  };

  return lines.slice(creationLine + 1).some(titleReplyLooksUsable);
}
function currentTurnConversation(messages: ProviderMessage[]): ProviderMessage[] {
  let lastUserIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "user") lastUserIndex = index;
  });
  return lastUserIndex >= 0 ? messages.slice(lastUserIndex) : [];
}

function toolResult(messages: ProviderMessage[], name: string) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "tool") continue;
    const result = message.results.find((item) => item.name === name);
    if (result) return result;
  }
  return undefined;
}

function successfulToolResult(messages: ProviderMessage[], name: string): string | undefined {
  const result = toolResult(messages, name);
  return result && !result.isError ? result.content : undefined;
}

function resultItems(content: string | undefined): unknown[] {
  if (!content) return [];
  try {
    const parsed = JSON.parse(content) as { items?: unknown };
    return Array.isArray(parsed.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

function matchingCalendarBlocks(text: string, items: unknown[]): Array<{ id: string; title: string }> {
  const blocks = items.filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item)
      && (item as Record<string, unknown>).kind === "schedule_block"
      && typeof (item as Record<string, unknown>).id === "string",
  ).map((item) => ({ id: String(item.id), title: typeof item.title === "string" ? item.title : "" }));
  const normalized = normalizeDialogueText(text);
  const titleMatches = blocks.filter((block) => {
    const title = normalizeDialogueText(block.title);
    return title.length >= 2 && normalized.includes(title);
  });
  if (titleMatches.length > 0) return titleMatches;
  if (/(?:موضوع|عنوان|به نام|\bcalled\b|\bnamed\b)/iu.test(normalized)) return [];
  return blocks;
}

/**
 * Select a forced function only for high-confidence actions with enough input.
 * This prevents a model from replying conversationally instead of executing a
 * clear request, while preserving clarifying questions for incomplete requests.
 */
export function requiredToolForChatTurn(
  intent: ChatContextIntent,
  text: string,
  allowedToolNames: readonly string[],
  conversation: ProviderMessage[],
): string | undefined {
  const normalizedText = normalizeDialogueText(text);
  const allowed = new Set(allowedToolNames);

  // Personal agenda questions need live workspace data, not a generic model
  // response. Force each available read once when deterministic prefetch did
  // not already cover it; successful prefetched tools are removed from allowed.
  if (intent === "workspace_insight" && PERSONAL_AGENDA_QUERY_CUE.test(normalizedText)) {
    for (const name of ["get_my_work_calendar", "list_my_work_tasks"] as const) {
      if (allowed.has(name) && !toolResult(conversation, name)) return name;
    }
  }

  if (intent === "workspace_insight" && isRecommendationRequest(normalizedText) && allowed.has("get_my_work_next_actions")) {
    const priorRecommendation = toolResult(conversation, "get_my_work_next_actions");
    if (!priorRecommendation || priorRecommendation.isError) return "get_my_work_next_actions";
    return undefined;
  }

  // Explicit recovery requests must run the deterministic rescheduler even
  // when the dialogue classifier otherwise labels them as a workspace insight.
  if (RESCHEDULE_CUE.test(normalizedText) && allowed.has("propose_reschedule")) {
    const priorProposal = toolResult(conversation, "propose_reschedule");
    if (!priorProposal || priorProposal.isError) return "propose_reschedule";
    return undefined;
  }

  if (intent !== "workspace_change") return undefined;

  if ((isFlexibleCalendarPlacementRequest(normalizedText) || isExplicitCalendarRequest(normalizedText))
    && !TASK_CUE.test(normalizedText)
    && !ROUTINE_CUE.test(normalizedText)
    && !RECURRENCE_CUE.test(normalizedText)
    && allowed.has("get_my_work_calendar")) {
    const calendar = successfulToolResult(conversation, "get_my_work_calendar");
    if (!calendar && !toolResult(conversation, "get_my_work_calendar")) return "get_my_work_calendar";
  }

  const calendarMove = (CALENDAR_BLOCK_MOVE_CUE.test(normalizedText) || CALENDAR_BLOCK_TITLE_UPDATE_CUE.test(normalizedText)) && (!TASK_CUE.test(normalizedText) || CALENDAR_CUE.test(normalizedText));
  const calendarDelete = CALENDAR_BLOCK_DELETE_CUE.test(normalizedText) && !calendarMove;
  if (calendarMove || calendarDelete) {
    const lookupTool = allowed.has("get_my_work_calendar") ? "get_my_work_calendar" : allowed.has("get_calendar") ? "get_calendar" : undefined;
    if (!lookupTool) return undefined;
    const lookupResult = successfulToolResult(conversation, lookupTool);
    if (!lookupResult && !toolResult(conversation, lookupTool)) return lookupTool;
    if (!lookupResult) return undefined;
    const candidates = matchingCalendarBlocks(normalizedText, resultItems(lookupResult));
    if (candidates.length === 1) {
      const mutationTool = calendarMove ? "update_calendar_block" : "delete_calendar_block";
      if (allowed.has(mutationTool)) {
        const priorMutation = toolResult(conversation, mutationTool);
        if (!priorMutation || priorMutation.isError) return mutationTool;
      }
    }
    return undefined;
  }

  const isTaskCreation = CREATE_TASK_CUE.test(normalizedText);
  // Ask for the missing title before spending a provider/read round on team
  // member lookup. The deterministic chat path returns the clarification.
  if (isTaskCreation && !hasExplicitTaskTitle(text)) return undefined;
  const assignmentRequested = MEMBER_CUE.test(normalizedText);
  if (isTaskCreation && assignmentRequested && allowed.has("list_workspace_members")) {
    // Resolve the assignee from the authenticated workspace in this turn.
    // Never reuse an old member list from a previous user request.
    const currentTurn = currentTurnConversation(conversation);
    const memberLookup = successfulToolResult(currentTurn, "list_workspace_members");
    if (!memberLookup && !toolResult(currentTurn, "list_workspace_members")) return "list_workspace_members";
    if (!memberLookup) return undefined;
  }
  const isTaskDelete = TASK_DELETE_CUE.test(normalizedText);
  const isTaskComplete = TASK_COMPLETE_CUE.test(normalizedText);
  const taskReschedule = TASK_CUE.test(normalizedText) && !CALENDAR_CUE.test(normalizedText);
  const isTaskUpdate = TASK_CUE.test(normalizedText) && TASK_UPDATE_CUE.test(normalizedText) && (!RESCHEDULE_CUE.test(normalizedText) || taskReschedule) && !isTaskCreation && !isTaskDelete && !isTaskComplete;

  if (isTaskCreation && allowed.has("create_task")) {
    const priorCreate = toolResult(conversation, "create_task");
    if (!priorCreate || priorCreate.isError) return "create_task";
    return undefined;
  }

  if (isTaskDelete || isTaskComplete || isTaskUpdate) {
    const taskLookupTool = MY_WORK_CUE.test(normalizedText) && allowed.has("list_my_work_tasks") ? "list_my_work_tasks" : "list_tasks";
    if (!allowed.has(taskLookupTool)) return undefined;
    const taskList = successfulToolResult(conversation, taskLookupTool);
    if (!taskList && !toolResult(conversation, taskLookupTool)) return taskLookupTool;
    if (!taskList) return undefined;
    const matches = resultItems(taskList);
    if (matches.length === 1) {
      const mutationTool = isTaskDelete ? "delete_task" : (isTaskComplete || isTaskUpdate) ? "update_task" : undefined;
      if (mutationTool && allowed.has(mutationTool)) {
        const priorMutation = toolResult(conversation, mutationTool);
        if (!priorMutation || priorMutation.isError) return mutationTool;
      }
    }
  }

  const exactCalendarWrite = CALENDAR_WRITE_CUE.test(normalizedText) && EXACT_CALENDAR_RANGE_CUE.test(normalizedText) && CALENDAR_DATE_CUE.test(normalizedText);
  if (exactCalendarWrite && allowed.has("commit_schedule")) {
    const isExistingTask = TASK_CUE.test(normalizedText) && !isTaskCreation;
    if (isExistingTask) {
      // My Work task lookup spans personal and assigned team workspaces. The
      // subsequent commit_schedule path can safely write linked blocks there.
      const taskLookupTool = allowed.has("list_my_work_tasks") ? "list_my_work_tasks" : "list_tasks";
      if (allowed.has(taskLookupTool)) {
        const taskList = successfulToolResult(conversation, taskLookupTool);
        if (!taskList && !toolResult(conversation, taskLookupTool)) return taskLookupTool;
        if (!taskList || resultItems(taskList).length !== 1) return undefined;
      }
    }

    const calendarTool = isExistingTask || PERSONAL_ACTIVITY_CUE.test(normalizedText) ? "get_my_work_calendar" : "get_calendar";
    const calendarResult = successfulToolResult(conversation, calendarTool);
    if (allowed.has(calendarTool) && !calendarResult && !toolResult(conversation, calendarTool)) return calendarTool;
    if (calendarResult) {
      const priorCommit = toolResult(conversation, "commit_schedule");
      if (!priorCommit || priorCommit.isError) return "commit_schedule";
    }
  }

  return undefined;
}

export function chatOutputBudget(intent: ChatContextIntent, configuredLimit: number, text = ""): number {
  const base = intent === "planning" ? 1100 : intent === "general_assistance" ? 640 : 800;
  const preferred = DETAIL_CUE.test(text) ? base + 300 : SHORT_CUE.test(text) ? Math.max(400, base - 180) : base;
  return Math.max(128, Math.min(configuredLimit, preferred));
}
