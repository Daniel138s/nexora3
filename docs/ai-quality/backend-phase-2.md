# Nexora — فاز ۲: یکپارچه‌سازی زمان‌بندی

**حکم پذیرش: NO-GO / BLOCKED برای پذیرش کامل فاز ۲.** بررسی call graph نشان داد مسیرهای اصلی از قبل به یک planner قطعی و pure متصل‌اند؛ بازنویسی سرویس‌ها یا ساخت engine موازی لازم نبود. تغییرات محدود به اصلاح مرز زمانی replan به روزهای تقویمی محلی، یکسان‌کردن snapshot ساعت در اعتبارسنجی دقیق، و کنترل ورودی/تطبیق demand در planner است. تست‌های unit/regression آفلاین موفق‌اند؛ typecheck/build به TLS Prisma مسدودند و DB/worker integration عمداً اجرا نشده‌اند چون ایزولاسیون disposable تأیید نشد. بنابراین شواهد لازم برای ادعای parity پایدارِ adapterها، commit ایمن و آمادگی محصول وجود ندارد. Phase 3 شروع نشده است.

## مبنا و نگهداری Phase 1

- شاخهٔ جاری: `arena/97639e94-nexora3`؛ commit پایه: `aa670b7bf5b21c649e0eafbcbba33990491ae5e2`.
- baseline اجرایی Phase 2 همان working tree دارای اصلاحات Phase 1 است، نه فایل‌های پاک commit پایه. گزارش و تغییرات Phase 1 حفظ شده‌اند: `docs/ai-quality/backend-phase-1.md`، planner fallback و ترتیب prerequisite، محاسبهٔ remaining estimate، تشخیص/مجوزدهی فارسی و تست‌های executor.
- Phase 1 suite در اجرای نهایی این turn دوباره داخل مجموعهٔ ۱۹‌فایلی اجرا شد؛ هیچ fix یا assertion قبلی revert، bypass، skip یا تضعیف نشد.
- Node `v22.22.3`، npm `10.9.8`، Prisma `7.10.1`، Vitest `5.0.5` و TypeScript `5.9.3`. هیچ dependency، schema، migration، API response shape، shared public contract، provider/model یا frontend تغییر نکرد.
- شروع Phase 2: ۶ فایل مشخصه‌سازی موجود، **۸۲/۸۲ تست PASS**. قبل از ویرایش call graph و helperهای موجود بررسی شدند.

## نقشهٔ واقعی مسیرها و مقایسهٔ معماری قبل/بعد

| مسیر/ورودی | جریان واقعی پیش از این patch | نوع تفاوت | پس از این patch |
|---|---|---|---|
| `POST /schedule/propose` → `schedule.controller.propose` → `schedule.service.proposeSchedule` → `prepareSchedule` → `planSchedule` | بارگذاری scope یک workspace، کارهای باز و مجاز، تنظیمات/تقویم داخلی و خارجی، calibration و focus profile؛ خروجی preview است و این route به‌تنهایی block ذخیره نمی‌کند. | عمداً workspace-local و یک سناریو؛ با My Work scope یکسان نیست. | همان مسیر و همان قرارداد؛ planner demand اکنون قبل/بعد از اجرا validate/reconcile می‌شود. |
| `/schedule/adaptive-propose` → `proposeAdaptiveSchedule` → `buildAdaptiveSchedulingOptions` → سه بار `planSchedule` | یک `PlannerInput` و snapshot مشترک؛ سناریوهای balanced/lighter-load/longer-focus تنها پارامترهای policy متفاوت دارند. | رتبه‌بندی/ظرفیت سناریو متفاوت است؛ engine جدا نیست. | بدون تغییر orchestration یا وزن‌های سناریو. |
| My Work preview/next actions → `loadUnifiedSnapshot` → `buildPlannerInput` → `buildAdaptiveSchedulingOptions` | snapshot شامل personal tasks و taskهای assigned در teamهای قابل‌نوشتن، تعهدهای همهٔ تقویم‌ها، focus/behavior و ظرفیت؛ preview read-only است. `getMyWorkNextActions` تعداد روزهای API را در مرز به offset planner تبدیل می‌کند. | cross-workspace و adaptive؛ با مسیر workspace-local تفاوت دامنهٔ مجاز دارد. | بدون rewrite؛ همان core. |
| My Work proposal / recovery → `proposeMyWorkSchedule` یا `proposeMyWorkReschedule` → همان snapshot و planner | proposal در `SchedulePlanProposal` به‌صورت draft ذخیره می‌شود؛ recovery انتخاب missed/overdue را به ورودی محدود می‌کند و گذشته‌بودن deadline را به ریسک تبدیل می‌کند. | preview قابل commit در برابر route read-only؛ recovery mode مجزا و عمدی. | بدون تغییر write/approval semantics. |
| AI: `ai.tools` — `propose_schedule`, `propose_reschedule`, `commit_schedule` | proposalها به My Work service می‌روند؛ `commit_schedule` با proposalId/scenarioId به `commitMyWorkSchedulePlan` می‌رود، و exact/manual time مسیرهای جدا دارند. `chat.core` و `tool-executor` مستقل از planner، اجازه/approval/pending action را enforce می‌کنند. | AI ابزارِ نیت/درخواست است، نه مرجع slot یا مجوز. | فایل‌های authorization، executor، approval و idempotency تغییر نکردند؛ هیچ مسیر AI→DB جدید ایجاد نشد. |
| Trigger/worker → `processScheduleReplanBatch` → `processUserTriggers` → `buildReplan` → `planSchedule` → `validatePlanConstraints` → policy و transactional apply/proposal | این مسیر هم از planner مشترک استفاده می‌کند، ولی loader/replan normalization مستقل دارد؛ blockهای ثابت و movable را تفکیک می‌کند، زمان ثابت را یک‌بار از total estimate کم می‌کند، سپس طبق سیاست اتوماسیون apply یا proposal می‌سازد. | کمینه‌سازی تغییرات و frozen/locked blockها، reasonهای trigger و policy اتوماسیون عمدی‌اند. | loader/policy حفظ شد؛ محاسبهٔ horizon محلی شد و تقاضای planner در انتها تطبیق می‌شود. |
| Exact-time writes: `schedule.service.createBlocks/updateBlock`, `my-work.createMyWorkScheduleBlocks`, `tasks.createTaskWithSchedule` | مسیرهای نوشتن از `loadSchedulePolicyContext`, `assertScheduleBlocksWithinPolicy` و dependency validator مشترک استفاده می‌کنند؛ هر سرویس مرز transaction/scope خودش را دارد. | manual exact time می‌تواند بیرون availability باشد؛ proposal planner باید در availability قرار گیرد. | همهٔ callerهای این helper زمان مرجع واحد خود را به freshness validation می‌دهند؛ رفتار availability/role تغییر نکرد. |

**نتیجهٔ معماری:** قبل از تغییر، چند loader و چند policy/transaction boundary وجود داشتند، اما engineهای برنامه‌ریزی متعدد وجود نداشتند: adaptive/My Work از `buildAdaptiveSchedulingOptions` و در نهایت `planSchedule` استفاده می‌کنند؛ replan و legacy schedule همان planner را مستقیم فراخوانی می‌کنند. به همین دلیل مهاجرت کامل هر route به «common service» ریسک و تکرار غیرضروری می‌ساخت. اصلاح‌ها در مرزهایی انجام شد که واقعاً متفاوت/ناهمگرا بودند.

## فایل/تابع ← علت ← اصلاح ← assertion

| فایل/تابع | علت/تصمیم | اصلاح و تست |
|---|---|---|
| جدید `apps/api/src/modules/schedule/schedule-replan-time.ts`; `schedule-replan.service.ts:buildReplan` | قبلاً `horizonEnd` با `(horizonDays + 1) * 24h` ساخته می‌شد و `horizonDays` نیز از مدت سپری‌شده تقسیم بر ۲۴ ساعت به دست می‌آمد؛ بازهٔ fall-back DST می‌توانست روز محلی اضافی/کمتر بگیرد. | helper pure `scheduleReplanHorizon` scopeEnd را با اختلاف **تاریخ محلی** به offset planner تبدیل می‌کند و end-exclusive را با `planningHorizonEnd` می‌سازد. سیاست default=14 و clamp 1..30 حفظ است؛ timezone از user snapshot استفاده می‌شود. تست‌های New York پیش/پس از DST بهار/پاییز، scope end محلی، Tehran occurrenceهای ۷روزه و مرز end-exclusive را پوشش می‌دهند. |
| `schedule-policy.ts:loadSchedulePolicyContext` و callerها در `schedule.service.ts`, `my-work/scheduling.service.ts`, `tasks/task.service.ts` | helper freshness را با `new Date()` مستقل می‌سنجید، درحالی‌که policy comparison و dependency query همان درخواست ممکن بود `now` دیگری داشته باشند. | پارامتر داخلی اختیاری `now` افزوده شد و تمام callerهای تولیدی زمان snapshot خودشان را عبور می‌دهند؛ `createTaskWithSchedule` نیز یک بار زمان می‌گیرد و همان را در dependency filter، freshness و validation مصرف می‌کند. ورودی/خروجی عمومی تغییر نکرده است. تست pure policy موجود همچنان رفتار future/conflict/capacity را می‌سنجد؛ تست DB برای clock freshness اجرا نشده است. |
| `planner.ts:assertUniquePlannerDemand` جدید | Map/Set می‌توانست task ID تکراری را بی‌صدا collapse کند؛ برآورد منفی/NaN/Infinity پنهانی به default تبدیل می‌شد؛ ID بلوک موجود تکراری، تطبیق change set را مبهم می‌کرد. | ID خالی/تکراری task، ID تکراری preserved block و estimate منفی/غیرمتناهی رد می‌شوند؛ `null` همچنان تنها نشانگر unknown estimate است. regression تست هر مورد را assert می‌کند. |
| `planner.ts:assertPlannerDemandReconciled` جدید | engine atomic بودن placement را فرض می‌کرد، اما assertion runtime نداشت که demand ورودی ناپدید/دوبرابر نشود. | برای هر task، duration بلوک‌های fixed جداگانه credit می‌شود؛ بخش newly allocated باید دقیقاً برابر `planningEstimateMinutes` باشد یا، در صورت unscheduled بودن، صفر باشد. عدم تطبیق خطای داخلی می‌دهد. result/API shape تغییر نکرد. تست seeded، replay یکسان و برابری demand بین allocated/unscheduled را پوشش می‌دهد. |
| `planner.ts` و `schedule-replan-estimates.ts` Phase 1 | fixed block باید از total estimate یک‌بار کسر شود، movable block صرفاً preference است؛ Phase 1 پیش‌تر اصلاح کرده بود. | بدون تغییر در مسیر fallback Phase 1 یا سیاست fixed/movable؛ fixture 120 کل − 60 fixed = 60 باقی‌مانده و planner یک fixed + یک 60‌دقیقه‌ای تازه می‌دهد. Phase 1 regression حفظ شد. |

### قراردادهای workload و زمان

- نمونهٔ replan: task با کل estimate **۱۲۰ دقیقه** و fixed commitment **۶۰ دقیقه** → planner demand=۶۰؛ output شامل fixed ۶۰ + newly allocated ۶۰ است، پس کل کار ۱۲۰ است و fixed دوباره کسر یا دوباره شمرده نمی‌شود. اگر ۶۰ دقیقهٔ باقی‌مانده جا نشود، fixed حفظ و همان demand در تصمیم unscheduled باقی می‌ماند. محاسبهٔ total→remaining از helper Phase 1 است.
- occurrenceهای Tehran: هفت task/occurrence مستقل ۶۰‌دقیقه‌ای برای ۲۰ تا ۲۶ دسامبر، با full capacity → **۷ تاریخ متمایز، ۴۲۰ دقیقه**. وقتی ۲۱ تا ۲۳ دسامبر busy و spillover/deadline هر occurrence محدود است → **۴ مورد/۲۴۰ دقیقه برنامه‌ریزی‌شده، ۳ مورد/۱۸۰ دقیقه unscheduled با reason**؛ occurrence هشتم در ۲۷ دسامبر ساخته نمی‌شود. fixture این موارد را در core planner می‌سنجد، نه generation واقعی recurrence/DB.
- ظرفیت همچنان elapsed busy union + برنامه‌ریزی‌شده را نسبت به سقف روزانه حساب می‌کند؛ overlapping busyها در planner/policy ادغام می‌شوند. در این turn semantics سایر policyهای calendar/manual تغییر نکرد.
- horizon planner از مفهوم legacy offset استفاده می‌کند: `0` یعنی امروز، `N` روز تا offset محلی N؛ adapterهایی که count روز می‌پذیرند باید در مرز تبدیل کنند. قرارداد public تغییر نکرد.

## تست و اجرا

| گیت/دستور | وضعیت | جزئیات |
|---|---|---|
| Baseline characterization، پیش از ویرایش Phase 2 | **PASS** | `SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts src/modules/schedule/adaptive-scheduling.test.ts src/modules/schedule/adaptive-rescheduling.test.ts src/modules/schedule/schedule-policy.test.ts src/modules/my-work/scheduling.schema.test.ts tests/unit/planner.test.ts tests/unit/replan-order.test.ts` — ۶ فایل، ۸۲/۸۲. |
| Phase 1 regressions + Phase 2 regression set | **PASS** | `SKIP_DB_MIGRATE=1 npx vitest run --config ./vitest.config.ts tests/unit/replan-order.test.ts tests/unit/agency-contrast.test.ts tests/unit/ai-p1-fa-agency.test.ts tests/unit/ai-p1-followup.test.ts tests/unit/ai-p1-routing-authorization.test.ts tests/unit/ai-p1-tool-execution-boundary.test.ts tests/unit/ai-p1-utterance-contrastive.test.ts tests/unit/semantic-intent.test.ts tests/unit/chat-context-router.test.ts tests/unit/ai-tool-authorization.test.ts tests/unit/ai-tool-policy.test.ts tests/unit/tool-executor.test.ts tests/unit/chat-prefetch-policy.test.ts tests/unit/planner.test.ts tests/unit/scheduling-contract.test.ts src/modules/schedule/schedule-policy.test.ts src/modules/schedule/adaptive-scheduling.test.ts src/modules/schedule/adaptive-rescheduling.test.ts src/modules/my-work/scheduling.schema.test.ts` — **۱۹ فایل، ۲۸۷/۲۸۷ تست**. شامل ۲۵۰ تست انتخابی Phase 1 و تست‌های بیشترِ policy/schema/adaptive/contract؛ اعداد هم‌پوشان با هم جمع نشده‌اند. |
| تست seeded invariants | **PASS** | seed=`421337`، ۳۰ fixture مستقل × ۱۲ task، هر fixture دو بار اجرا؛ demand atomic، عدم overlap+buffer، ظرفیت روزانه و deterministic output بررسی شد. در صورت شکست seed/case در خطا چاپ می‌شود. |
| Horizon/occurrence/ID/estimate regression جدید | **PASS** | `tests/unit/scheduling-contract.test.ts`، ۶ تست. |
| `git diff --check` | **PASS** | بدون whitespace error؛ untracked deliverables نیز جداگانه بررسی می‌شوند. |
| `npm run typecheck` | **BLOCKED** | پیش از `tsc`، `prisma generate` خطا داد: `request to https://binaries.prisma.sh/all_commits/d1b3f377ca835d73fd50954a5e22128b9ebdd6b8/debian-openssl-3.0.x/schema-engine.sha256 failed, reason: Client network socket disconnected before secure TLS connection was established`. TLS/verification دور زده نشد. |
| `npm run build` | **BLOCKED** | همان خطای Prisma TLS؛ پیش از compile. |
| `npm run test:unit` | **BLOCKED / NOT RE-RUN** | Phase 1 اجرای رسمی همین script را پیش از Vitest، در `prisma generate`، با همان TLS خطا متوقف کرد. این turn اجرای focused offline را انجام داد؛ این معادل script رسمی نیست. |
| `npm test`, `npm run test:integration` | **NOT RUN — DB isolation gate** | `tests/global-setup.ts` می‌تواند migration/DB تغییر دهد؛ disposable test DB و ایزولاسیون worker/queue در این sandbox مثبتاً اثبات نشده‌اند. reset/migration و DB access انجام نشد. |
| Existing integration files | **REVIEWED / NOT RUN** | `tests/integration/schedule.test.ts`, `schedule-replan.test.ts`, `schedule-triggers.test.ts`, `my-work-scheduling.test.ts` وجود دارند و بخش‌هایی از preview/commit، scope، trigger، undo، conflict و idempotent replay را دارند؛ هیچ‌یک در این turn اجرا یا تغییر داده نشد. تست واقعی `preview → approval → commit → reread`، stale version و worker delivery همچنان شواهد لازم دارد. |
| Adapter parity با DB | **BLOCKED** | pure shared-core/unitها PASS هستند، اما این turn actual routeها را با یک snapshot دیتابیسی یکسان در parity integration اجرا نکرده است. در نتیجه parity خروجی‌ها در دامنه‌های متفاوت ادعا نمی‌شود. |
| Worker E2E/queue و query counts | **NOT RUN** | هیچ worker واقعی، queue یا DB اجرا نشد؛ query count برابر **N/A**، نه صفر. |
| live model / conversational replay | **NOT RUN** | تغییری در AI prompt/provider نداشتیم و live call مجاز/لازم نبود. |

### مشاهدهٔ عملکرد planner (آفلاین و مصنوعی)

مقایسه در همان Node `v22.22.3`، همان process و fixtureهای deterministic، ۵ تکرار برای هر اندازه و median بر حسب ms انجام شد. baseline موقت، نسخهٔ Phase 1 planner (شامل اصلاحات P1) بدون validation/reconciliation افزودهٔ Phase 2 بود؛ بعد از مقایسه فایل موقت پاک شد. در هر اندازه، `blocks` و `unscheduled` قبل/بعد برابر بودند.

| تعداد task | Phase 1 median | Phase 2 median | اختلاف | خروجی Phase 2 |
|---:|---:|---:|---:|---|
| 10 | 212.883 ms | 215.755 ms | +1.3% | 11 block، 0 unscheduled |
| 100 | 842.877 ms | 823.597 ms | −2.3% | 54 block، 53 task unscheduled |
| 500 | 2,239.382 ms | 2,249.178 ms | +0.4% | 55 block، 452 task unscheduled |

این اندازه‌گیری pure planner روی یک workload مصنوعی است، نه route/DB/worker benchmark. اختلاف کوچک‌تر از دقت نتیجه‌گیری عملکردی در این setup است؛ هیچ ادعای speedup یا latency محصول مطرح نمی‌شود. Query count/DB cost اندازه‌گیری نشد.

## ریسک‌ها و تصمیم‌های حفظ‌شده

- **PASS:** هیچ scheduling engine موازی/solver/dependency جدید ساخته نشد؛ loader selection، data scope و side effects هر route باقی ماندند.
- **PASS در unit، تأیید runtime ناقص:** task/block identity نامعتبر رد می‌شود و planner demand را حفظ می‌کند؛ تطبیق DB demand هنوز در adapter integration اجرا نشده.
- **PASS در unit:** Phase 1 dependency completion، fallback نرم، estimate، فارسی و executor مرز authorization در مجموعهٔ ۲۸۷‌تستی همچنان سبز است.
- **NOT CHANGED / تفاوت عمدی:** legacy schedule در یک workspace و My Work در چند workspace برنامه می‌سازند؛ replan frozen/locked commitments را نگه می‌دارد و minimal change می‌خواهد؛ recovery فقط missed/overdue candidateها را می‌گیرد؛ manual exact time می‌تواند از availability خارج باشد ولی planner proposal نمی‌تواند. تبدیل این‌ها به یک mode بی‌تفاوت نیاز به تصمیم محصولی و parity evidence دارد.
- **BLOCKED:** timezone-scoped horizon اصلاح شده، اما data loader و transaction snapshot واقعی در DB و DST integration اجرا نشده؛ multi-day/overnight busy، leap/year-boundary، duplicate provider import، worker concurrent delivery و stale preview/commit هنوز باید در محیط disposable تست شوند.
- **BLOCKED:** فاز ۱ هم هنوز typecheck/build/integration تأییدشده ندارد؛ Phase 2 نیز با این patch نمی‌تواند full acceptance بگیرد. وضعیت کلی **NO-GO تا اجرای موفق typecheck/build و integration ایزوله** است.
- **NOT STARTED:** conversation redesign، autonomous features، personalization تازه یا Phase 3.

## فایل‌های تغییرکرده

### تغییرات Phase 2
- `apps/api/src/modules/schedule/schedule-replan-time.ts` — helper محلی برای horizon trigger.
- `apps/api/src/modules/schedule/schedule-replan.service.ts` — استفاده از horizon helper (همچنین Phase 1 estimate mapping).
- `apps/api/src/modules/schedule/schedule-policy.ts` — عبور snapshot `now` به calendar freshness.
- `apps/api/src/modules/schedule/schedule.service.ts` — همان snapshot به write policy validation.
- `apps/api/src/modules/my-work/scheduling.service.ts` — همان snapshot هنگام exact-time validation.
- `apps/api/src/modules/tasks/task.service.ts` — زمان واحد برای dependency، freshness و validation.
- `apps/api/src/modules/schedule/planner.ts` — duplicate/estimate guards و demand reconciliation (همچنین Phase 1 fixes).
- `apps/api/tests/unit/scheduling-contract.test.ts` — occurrence، DST، identity و seeded regression.

### تغییرات Phase 1 حفظ‌شده در working tree
- `apps/api/src/modules/ai/semantic-intent.ts`
- `apps/api/src/modules/ai/user-utterance.ts`
- `apps/api/src/modules/schedule/schedule-replan-estimates.ts`
- `apps/api/tests/unit/ai-p1-tool-execution-boundary.test.ts`
- `apps/api/tests/unit/agency-contrast.test.ts`
- `apps/api/tests/unit/ai-p1-fa-agency.test.ts`
- `apps/api/tests/unit/replan-order.test.ts`
- `docs/ai-quality/backend-phase-1.md`

هیچ فایل integration جدید یا تغییر integration test در این turn انجام نشد؛ suiteهای موجود شناسایی شدند، اما اجرای آن‌ها بدون DB/worker disposable ممنوع بود. این مورد مانع پذیرشِ کامل است، نه PASS پنهان.

## ترتیب بازگشت

هیچ migration/schema تغییر نکرده است. برای rollback محدود Phase 2، ابتدا برگردانید: (۱) horizon helper و import/استفاده‌اش در `schedule-replan.service.ts`، (۲) پاس‌دادن `now` در policy context و callerها، (۳) guard/reconciliation جدید planner و `scheduling-contract.test.ts`. در `planner.ts` و `schedule-replan.service.ts` فقط hunks فاز ۲ بازگردانده شوند؛ **اصلاحات Phase 1 را با بازگردانی کامل فایل حذف نکنید**. چون تغییری commit نشده، بازبینی diff و revert دقیق hunks فعلاً امن‌ترین روش است.
