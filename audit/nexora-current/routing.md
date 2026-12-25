# فاز ۵ — ممیزی تصمیم‌های مسیریابی چت (فقط‌خواندنی)

دسته‌ها: **معنایی** = تصمیم درباره معنای درخواست؛ **امنیتی** = جلوگیری از اثر/دسترسی نامجاز؛ **اعتبارسنجی** = درستی داده/قرارداد؛ **محاسبه** = استخراج/محاسبه مقادیر؛ **بهینه‌سازی** = هزینه/سرعت/پایداری. «اثر بر انتخاب مدل» یعنی مدل در آن نقطه چند ابزار می‌بیند/می‌تواند صدا بزند.

## زنجیره تصمیم هر نوبت

`resolveChatContextIntent` (regex/cue) → `classifySemanticIntent` → مدل فهم مکالمه (`understand_conversation`, احتمالاً جدا) → `resolveConversationPlan` (تنها نقطه تصمیم ابزارها) → انتخاب کاتالوگ در `chat.core` → dispatcher هنگام اجرا → گیت‌های صف/تأیید.

## جدول شرط‌ها (فایل:خط)

| # | محل | شرط/تصمیم | دسته | اثر بر انتخاب مدل |
|---|---|---|---|---|
| 1 | `chat-context-router.ts:423` `resolveChatContextIntent` | intent قطعی از cueهای regex (TASK/CREATE_TASK/GOAL/… + دستورات تغییر صریح)؛ `new_topic` یا `isInstructionalQuestion` → `general_assistance` (:426، :429) | معنایی (هیوریستیک قطعی) | فقط کاندید؛ در طراحی agent-first فراهمی ابزار را تعیین نمی‌کند، ولی `intent=workspace_change` در autoExec (ردیف ۱۴) اثر دارد |
| 2 | `dialogue-intelligence.ts:131` `isInstructionalQuestion` | regex سؤال آموزشی (how-to/تعریف/«باید چیکار کنم؟») → general | معنایی | نوبت آموزشی وارد مسیر ابزارمحور نمی‌شود — ولی کاتالوگ کامل همچنان عرضه می‌شود (شاهد زنده greeting: ۵۵ ابزار) |
| 3 | `semantic-intent.ts:240` `classifySemanticIntent` | cue-score به قاب معنایی (route/domain/action/operation/صراحت) | معنایی | ورودی plan؛ به‌تنهایی ابزار کم/زیاد نمی‌کند |
| 4 | `conversation-understanding.ts:25` اسکیما + `:184,:197-204` | فهم مدل: `confidence<0.72` ⇒ بی‌اعتماد؛ عمل جهشی inferred/hypothetical ⇒ writesAllowed=false | معنایی + امنیتی | پایه گیت ردیف ۵؛ فهم غیرقابل‌اعتماد یعنی مدل نمی‌تواند با حرفش write باز کند |
| 5 | `conversation-router.ts:39-52,88-94` `resolveConversationPlan` | `blocksUnconfirmedWrite`: confidence≥0.72 + action جهشی در {create,update,delete,complete,assign,schedule,reschedule} + (operation غیر write/mixed یا explicitness≠explicit) | **امنیتی** | intent اجباری `general_assistance` + فقط `CORE_READ_TOOL_NAMES` (**۲۱ ابزار خواندنی**) — مدل writeها را نمی‌بیند. شاهد زنده فاز ۵: در این حالت دقیقاً ۲۱ ابزار عرضه شد |
| 6 | `conversation-router.ts:95` | در غیر این صورت `selectedToolNames = CHAT_TOOL_CATALOG` | بهینه‌سازی/معماری | مدل **هر ۵۵ ابزار** را می‌بیند و خودش از روی شرح ابزارها انتخاب می‌کند (v18.93) |
| 7 | `chat.core.ts:831` | `isCompletedTaskReadFollowUp`: نوبت خواندنی درباره تسک تکمیل‌شده قبلی ⇒ بازپخش create ممنوع | امنیتی/اعتبارسنجی | فقط خواندنی‌ها (فیلتر روی selectedNames) |
| 8 | `chat.core.ts:901-928` | `goalPlanRequest` (هدف فعال + نیاز به refresh پلن) | معنایی/محاسبه | ردیف ۹ را فعال می‌کند |
| 9 | `chat.core.ts:1076,1507,1548-1555` | goal-plan ⇒ `selectedNames=["propose_goal_plan"]` و `requiredToolName` ⇒ `toolChoice:{name}` اجباری + دستور سیستمی «دقیقاً همین ابزار» | امنیتی (اجبار) | مدل **دقیقاً ۱ ابزار** دارد و انتخابش صفر است؛ پاسخ متنیِ بدون فراخوانی در gateway رد می‌شود (ردیف ۱۰) |
| 10 | `gateway.ts:152-160` | اگر toolChoice اجباری بود و provider فراخوانی برنگرداند ⇒ `502 AI_REQUIRED_TOOL_NOT_CALLED` | اعتبارسنجی | راند اجباری نمی‌تواند به متن تنزل کند؛ هیچ اثری اجرا نمی‌شود |
| 11 | `chat.core.ts:1107` `planPrefetch` | اگر `AI_CHAT_PREFETCH` و turnKind≠greeting: خواندن‌های گسترده سمت سرور قبل از مدل | بهینه‌سازی/محاسبه | ابزارها همچنان برای مدل هست (prefetch اضافه است، جایگزین نیست)؛ greeting از prefetch معاف ولی کاتالوگ کامل می‌گیرد |
| 12 | `chat.core.ts:1539,1608,1618` | `hasExplicitActionIntent` (+ repairهای stall/action، هرکدام حداکثر یک راند): مدل کاری نکرده ⇒ یک راند ترمیم با دستور «الان ابزار بزن یا جواب کامل بده» | محاسبه/اعتبارسنجی | انتخاب ابزار را تحمیل نمی‌کند ولی «فقط وعده دادن» را می‌بندد؛ در پایان شکست صادقانه (canned) به‌جای ادعای موفقیت |
| 13 | `chat.core.ts:1673-1691` | حداکثر یک write در هر چرخه تأیید؛ تا pending قبلی تعیین تکلیف نشده write دوم رد می‌شود | امنیتی | مدل نمی‌تواند چند تغییر را پشت‌سرهم صف کند |
| 14 | `chat.core.ts:~1693-1700` | فراخوانی ابزارِ عرضه‌نشده (`!allowedToolNames`) ⇒ رد با isError، بدون اجرا | امنیتی | حتی اگر مدل نام ابزار بشناسد، dispatcher همان لیست عرضه‌شده را enforce می‌کند — شاهد زنده: create_task در حالت blocked رد شد |
| 15 | `chat.core.ts:~1720` (عنوان تسک) | عنوان create_task باید در متن کاربر/اسلات فهم/نتایج ابزار قبلی زمین‌گیر باشد؛ عنوان ساخته مدل رد می‌شود | اعتبارسنجی/امنیتی | مدل حق اختراع عنوان ندارد |
| 16 | `chat.core.ts:~1745` `autoExec` | `(intent=="workspace_change" ‖ trusted explicit understanding) && !blocksUnconfirmedWrite` ⇒ اجرای همان‌turn از مسیر تأیید | امنیتی | «دستور صریح کاربر» ⇒ بدون دور دوم تأیید؛ هر وضعیت دیگر ⇒ pending. شاهد زنده: explicit⇒اجرا، conf پایین⇒pending |
| 17 | `chat.core.ts:2104-2135` | `approve_pending_action`/`reject_pending_action` فقط با فهم قابل‌اعتماد (conf≥0.72 + explicit + ارجاع به بافت قبلی) | **امنیتی** (مهم‌ترین گیت فاز ۵) | فراخوانی مدل به‌تنهایی هرگز تأیید نمی‌کند؛ شاهد زنده هر دو جهت (block/allow) |
| 18 | `chat.core.ts:168-265` `queuePendingAction` | قفل جهش کاربر + dedupe (args کانونی + taskVersion، پنجره ۲ دقیقه) + انقضا؛ autoExec برای executed تکراری هم dedupe دارد | اعتبارسنجی/امنیتی | تکرار اثر در retry/double-send بسته است |
| 19 | `chat.core.ts:2491` `approveAction` / `:2680` `rejectAction` | مالکیت (user+workspace) + قفل ردیف + claim وضعیت + انقضا + اعتبارسنجی اسکیما + نسخه تسک + رسید idempotency (`ai-action:<id>`) | امنیتی/اعتبارسنجی | approve فقط مالک، دقیقاً یک بار؛ تکرار 409 `ACTION_CLOSED` (زنده تأیید شد ×۲ مسیر) |
| 20 | `chat.core.ts:82,2093` | سقف نتیجه ابزار `MAX_TOOL_RESULT_CHARS=4500` (برش با نشانگر) | محاسبه/بهینه‌سازی | داده ورودی مدل سقف دارد |
| 21 | `chat-context-router.ts:135,169` | `CORE_READ_TOOL_NAMES` (۲۱) و `CHAT_TOOL_CATALOG` (۵۵) — با تست رجیستری همگام (ai GET: ALL=55/READ=24/WRITE=31 زنده از `toolDefinitions()`) | بهینه‌سازی | کاتالوگ اسمی؛ `propose_*`های سه‌گانه در CORE_READ نیستند (intent-gated) ولی در کاتالوگ کامل هستند |

## مدل کجا انتخابش را از دست می‌دهد؟

- **۰ ابزار:** در طراحی فعلی مسیر صریح greeting⇒[] یافت نشد. شاخه `tools.length===0` در `chat.core.ts:1472` دفاعی است؛ `selectedNames` در عمل هرگز خالی نمی‌شود. شاهد زنده: نوبت سلام هم ۵۵ ابزار گرفت (بدون فراخوانی فهم). پیامد هزینه‌ای: اسکیمای ابزارها در هر نوبت ≈64,730 کاراکتر (~21.5k توکن برآوردی در لاگ API) — فرصت بهینه‌سازی، فعلاً تغییر نکرد.
- **۱ ابزار:** فقط راند اجباری goal-plan (`propose_goal_plan` + toolChoice). هیچ مسیر دیگری toolChoice اجباری نمی‌گذارد.
- **۲۱ خواندنی:** `blocksUnconfirmedWrite` (ردیف ۵) و completed-task follow-up (ردیف ۷).
- **۵۵ کامل:** پیش‌فرض همه نوبت‌های دیگر (از جمله greeting و general). در این حالت انتخاب ابزار واقعاً با مدل است، اما dispatcher (ردیف‌های ۱۳–۱۷) و صف pending (۱۸–۱۹) اثر را قفل می‌کنند.

## نیازمندی‌های شناخت (سند گام‌ها §۵.۴) در برابر توان موجود

| نیاز | پوشش موجود (ابزار/سرویس واقعی) | شکاف |
|---|---|---|
| شناخت سابقه | `list_pending_actions` (با args ذخیره‌شده)، dialogue-state سمت سرور، `get_progress`، `list_goal_plan_drafts` | — (زنده: list_pending_actions در سناریوها) |
| تعهدات | `list_tasks`، `get_my_work_next_actions`، `list_reminders`، `list_my_work_tasks` | — |
| ظرفیت | `get_team_analytics` (نمای capacity) | ابزار اختصاصی ظرفیت شخصی وجود ندارد؛ مدل از چند خواندنی جمع می‌کند |
| زمان آزاد | `get_calendar`، `get_my_work_calendar` | ابزار «یافتن بازه آزاد» نیست؛ محاسبه با مدل روی خواندنی‌ها |
| الگوی تمرکز | `get_focus_insights`، `list_focus_sessions` | — |
| پیشرفت بلندمدت | `get_progress`، `goal_intelligence`، `list_goals` | روند تاریخی (trend) اختصاصی نیست |
| شبیه‌سازی بدون تغییر | `propose_schedule`، `propose_reschedule` (planning، بدون نوشتن تقویم)، `propose_goal_plan` (draft) | شبیه‌سازی سناریوهای «چه می‌شود اگر» محدود به زمان‌بندی و پلن هدف است |

داده واقعاً در دسترس (زنده تأییدشده در فاز ۵): تسک‌ها، روتین‌ها، pending actionها و جستجوی workspace خالی/پر. بقیه ردیف‌ها بر اساس رجیستری و سرویس مقصد در `tools.csv` ثبت شده‌اند، نه اجرای زنده تک‌تک.

## مشاهدات جانبی

- کامنت `chat.core.ts:~1081` هنوز می‌گوید «47 tools» درحالی‌که رجیستری ۵۵ است — دریفت مستندات (بی‌اثر رفتاری).
- `propose_goal_plan` با mode=read ثبت شده ولی draft ذخیره می‌کند (`tools.csv` اثر واقعی را draft-write زده).
- هیچ شرطی در مسیر چت بر اساس رشته فارسیِ خاص برای «مجوز» پیدا نشد؛ گیت‌ها روی اعتماد/صراحت فهم مدل و intent قطعی‌اند. regexها intent را می‌سازند ولی به‌تنهایی مجوز اجرا نمی‌دهند (به‌جز `intent=workspace_change` در autoExec — ردیف ۱۶ — که با `!blocksUnconfirmedWrite` قفل شده و شاهد زنده‌اش فقط روی دستور صریح کاربر اجرا شد).
