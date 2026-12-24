# Nexora — فاز ۱: صحت و قابلیت اتکای Backend

**وضعیت تحویل: ناقص / مسدود (PARTIAL / BLOCKED)، نه پذیرش فاز ۱.** رگرسیون‌های آفلاین منتخب planner و تشخیص/مجوزدهی اکنون موفق‌اند. دریافت Prisma schema engine در این محیط به خطای TLS می‌رسد؛ در نتیجه typecheck، build و اسکریپت کامل unit پیش از کامپایل/اجرای تست متوقف می‌شوند. مجموعه‌های integration دیتابیس/worker عمداً اجرا نشدند، چون disposable بودن DB و ایزولاسیون worker به‌طور مثبت تأیید نشد. هیچ DB، تقویم، queue یا notification عملیاتی و هیچ مدل زنده‌ای استفاده نشد. فاز ۲ شروع نشده است.

## مبنا و محیط

- شاخه: `arena/97639e94-nexora3`؛ commit مبنا: `aa670b7bf5b21c649e0eafbcbba33990491ae5e2`؛ working tree پیش از فاز ۱ پاک بود.
- Node `v22.22.3`، npm `10.9.8`، lockfile پروژه در `apps/api/package-lock.json` (نسخهٔ ۳)؛ نسخه‌های resolved: Prisma `7.10.1`، Vitest `5.0.5`، TypeScript `5.9.3`.
- Vitest config رسمی بررسی شد: `AI_PROVIDER=mock`، `DATABASE_URL` به `TEST_DATABASE_URL` نگاشت می‌شود (نام پیش‌فرض DB برابر `nexora_test`) و setup فقط با `SKIP_DB_MIGRATE=1` از migration صرف‌نظر می‌کند. `apps/api/.env` وجود نداشت. چون disposable بودن DB و worker پیش‌فرض تأیید نشد، هیچ migration یا تست وابسته به DB اجرا نشد.
- فایل supplied یعنی `ai-p1-followup.test.ts` در مخزن حاضر و بدون تغییر بود و با upload بایت‌به‌بایت برابر است؛ SHA-256: `50c0b6fc779b84cd0a27e7529ab73066700bf089bc09ba9c9f993a43249d9ea7`. سه فایل تست دیگرِ مورد اشاره در دستور، در upload directory موجود نبودند؛ تست‌های مکمل با نام‌های `replan-order.test.ts`، `agency-contrast.test.ts` و `ai-p1-fa-agency.test.ts` نوشته شدند. هیچ انتظار تست یا fixture موجودی برای سبز شدن تغییر نکرد و تستی skip نشد.

## بازتولید پیش از اصلاح

پیش از تغییرات production فاز ۱، با config رسمی Vitest و `SKIP_DB_MIGRATE=1`، `planner.test.ts` و تست supplied تغییرنیافتهٔ P1.1 اجرا شدند: **۵۶/۵۶ موفق**. اجرای baseline برای سه مجموعهٔ مکمل جدید **۱۲ شکست / ۱۶ موفق از ۲۸ تست** نشان داد:

- Planner: پنج شکست. هنگام replanning، پایان آخرین بلوک ثابت با پایان کار تخصیص‌یافتهٔ جدید جایگزین می‌شد؛ همچنین جای‌گذاری یک chunk در اسلات دیرهنگام می‌توانست ادامهٔ همان کارِ قابل‌تقسیم را ناممکن کند، با وجود آن‌که جای‌گذاری دیگری از همان اسلات‌های اولیه شدنی بود.
- Agency/intent: هفت شکست. پنج فرم فارسیِ خودجهت‌دهی/نصیحت/نفی و دو فرم انگلیسیِ اقدام شخصی/بحث زبانی باعث پیشنهاد زمان‌بندی ناخواسته یا برداشت نادرستِ واگذاری اختیار می‌شدند.

این‌ها بازتولید رفتار با assertionهای قرمز بودند؛ انتظارها تضعیف نشدند. اجرای نهایی unit که در ادامه آمده، مجموعهٔ قبلی ۱۷۵‌تستی P1.1 را نیز دوباره در خود داشت.

## تغییرات: علت ← اصلاح ← assertion

| فایل/تابع | علت | اصلاح و شواهد |
|---|---|---|
| `apps/api/src/modules/schedule/planner.ts` — `planSchedule` | پس از ثبت بلوک‌های ثابت در `scheduledEndByTask`، chunkهای تازه پایان قبلی را overwrite می‌کردند؛ وابسته ممکن بود پیش از پایان آخرین chunk قفل‌شده شروع شود. | بیشینهٔ زمان پایان میان بلوک‌های ثابت و جای‌گذاری تازه حفظ می‌شود. تست‌ها ترتیب ورودی معکوس، چند prerequisite، چند chunk قفل‌شده، prerequisite تکمیل‌شده و شروع وابسته در پایان قفل را می‌پوشانند. |
| `planner.ts` — جای‌گذاری پیرامون `tryPlace` | رتبه‌بندی بر اساس محل قبلیِ قابل‌جابه‌جایی یا امتیاز focus می‌توانست یک split را در اسلاتی بگذارد که ادامه‌اش ناممکن شود، با آن‌که جای‌گذاری شدنی از اسلات‌های اصلی وجود داشت. | فقط در شکست تلاش اول، دقیقاً یک retry از state اصلی و بدون رتبه‌بندی movable/focus انجام می‌شود. Availability، busy blocks، شروع زودترین، deadline، سقف روزانه، dependency، timezone، buffer، splitting و قیود صریح باقی می‌مانند. ترجیح تلاش اول در صورت موفقیت حفظ می‌شود. تست‌ها سناریوی UTC 09–10 / 15–16، ظرفیت ناکافی، `splitAllowed=false`، deadline سخت پیش از اسلات دوم و عدم مصرف ظرفیت کار بعدی را می‌سنجند. `FocusWindow` در این پیاده‌سازی signal رتبه‌بندی است، نه زمان محافظت‌شده. ادعای optimality کلی مطرح نمی‌شود. |
| `schedule-replan.service.ts` و `schedule-replan-estimates.ts` جدید | سرویس replan برآورد کل کار را می‌گیرد و دقیقه‌های ثابت را پیش از planner کم می‌کند؛ بدون تست مرز مشخص ممکن بود باقیمانده دوباره کسر شود. | نرمال‌سازی موجود به `remainingEstimateMinutes` منتقل و همان helper در سرویس استفاده می‌شود. برآورد کل ۱۲۰ دقیقه با ۶۰ دقیقهٔ ثابت، ۶۰ دقیقه به planner می‌دهد؛ fixture علاوه‌بر آن یک بلوک ثابت و یک بلوک جدید ۶۰‌دقیقه‌ای را assert می‌کند. این unit test مرز mapping سرویس است، نه integration دیتابیسی `buildReplan`. |
| `user-utterance.ts`، `semantic-intent.ts` | تشخیص محدودِ صرف فعل فارسی، درخواست اول‌شخص و عبارت وجهی را از هم جدا نمی‌کرد؛ «خودم انجام می‌دهم» یا «باید/چطور انجام بدهم؟» می‌توانست به‌عنوان دستور تلقی شود و خواست منفی draft را قابل‌اجرا باقی بگذارد. عبارت زبانی «توضیح بده» همراه با حرف تعریف نیز از محافظ meta-language عبور می‌کرد. | تشخیص ترکیبی و محدود برای نفی خواسته و صرف خودجهت‌دهی فارسی اضافه شد؛ طبقه‌بندی پرسش آموزشی حفظ شد و حالت meta-language برای «توضیح عبارت» اصلاح شد. عبارت‌های fixture به‌صورت phrase-specific در production hardcode نشدند؛ پرسش‌ها یا اول‌شخص‌ها به‌طور کلی رد نمی‌شوند. |
| `ai-p1-tool-execution-boundary.test.ts`، `agency-contrast.test.ts`، `ai-p1-fa-agency.test.ts` | assertion روی helper به‌تنهایی نشان نمی‌دهد provider در صورت درخواست proposal غیرمجاز چه side effectی ایجاد می‌کند. | تست‌های contrastive دوزبانه، زنجیرهٔ intent → route → ابزارهای منتخب → مجوز مستقل draft/approval را ردگیری می‌کنند. تست مرز executor درخواست‌های proposal شبیه provider را برای پنج مورد فارسیِ بدون واگذاری اجرا می‌کند و عدم فراخوانی callbackهای mock persistence تقویم/draft را می‌سنجد؛ واگذاری صریح فارسی callback proposal را یک‌بار و commit را صفر بار فرا می‌خواند. هیچ pending action یا ردیف تقویم واقعی ساخته یا بررسی نشده است. |

## نتایج اجرای نهایی

| حوزه | وضعیت | نتیجه |
|---|---|---|
| مجموعهٔ منتخب unit آفلاین | **PASS** | config رسمی Vitest با `SKIP_DB_MIGRATE=1`؛ **۱۴ فایل، ۲۵۰/۲۵۰ تست**. شامل دامنهٔ ۱۷۵‌تستی قبلی P1.1، مرز executor توسعه‌یافته، رگرسیون‌های planner و agency دوزبانه است. این عدد حاصل یک اجرای واحد است و با اجراهای هم‌پوشان جمع نشده است. |
| تست‌های مکمل جدید | **PASS** | ۳۱/۳۱ در `replan-order.test.ts` (۱۳)، `agency-contrast.test.ts` (۹) و `ai-p1-fa-agency.test.ts` (۹). این‌ها بخشی از ۲۵۰ تست بالا هستند، نه افزوده به آن. |
| `npm run ai:benchmark:stress` | **PASS** | ۵۰۰/۵۰۰؛ ۲۵۰ فارسی و ۲۵۰ انگلیسی؛ ۱۰۰/۱۰۰ برای هر یک از پنج گروه؛ provider calls صفر، DB writes صفر. |
| `npm run ai:benchmark:intent` | **PASS** | ۱۶۳/۱۶۳، ۱۰۰٪. |
| `npm run ai:benchmark:semantic` | **PASS** | ۳۰/۳۰، ۱۰۰٪. |
| `npm run ai:benchmark:conversation:routing` | **PASS — فقط routing** | بنچمارک آفلاین router برابر ۲۷/۲۷؛ provider calls صفر و DB writes صفر. این اجرای مکالمه با مدل نیست. |
| `npm run ai:benchmark:conversation -- --suite=smoke` | **LOAD FAILURE / NOT RUN** | preflight پیش از ورود به caseها با `ERR_MODULE_NOT_FOUND` برای `src/generated/prisma/client.js` متوقف شد؛ provider call انجام نشد. replay زندهٔ نوبت‌به‌نوبت همچنان تأییدنشده است و `--live` اجرا نشد. |
| `npm run typecheck` | **BLOCKED پیش از `tsc`** | `prisma generate` نتوانست engine ثابت `d1b3f377ca835d73fd50954a5e22128b9ebdd6b8` را از `binaries.prisma.sh` دریافت کند: `Client network socket disconnected before secure TLS connection was established`. |
| `npm run build` | **BLOCKED پیش از `tsc`** | همان خطای TLS در دریافت Prisma engine. |
| `SKIP_DB_MIGRATE=1 npm run test:unit` | **BLOCKED پیش از Vitest** | اسکریپت ابتدا `prisma generate` را اجرا می‌کند و با همان خطای TLS متوقف می‌شود. دستور focused آفلاین بالا به‌طور مستقل اجرا شد. |
| `npm test` و `npm run test:integration` | **NOT RUN — شرط ایزولاسیون** | این اسکریپت‌ها می‌توانند DB تست را migrate/استفاده کنند. DB disposable و منابع worker ایزوله تأیید نشدند و Prisma client تولیدشده نیز در دسترس نبود. reset یا migration انجام نشد. |
| Worker trigger E2E و بازخوانی رکوردها | **NOT RUN** | مسیرهای `processScheduleReplanBatch` و `enqueueScheduleTrigger` در کد بررسی شدند، اما DB/worker ایزوله موجود نبود. unitهای جدید رفتار trigger، deduplication، retry یا ردیف ذخیره‌شده را اثبات نمی‌کنند. |
| بنچمارک مدل زنده | **NOT RUN** | اجازهٔ صریح برای فراخوانی زنده ارائه نشده بود؛ فقط بررسی آفلاین اجرا شد. |
| `git diff --check` | **PASS** | هنگام آماده‌سازی گزارش بدون خطا. |

## side effectها، ریسک‌های باقیمانده و آمادگی فاز

- شمارنده‌های side effect بنچمارک آفلاین، مشاهدهٔ واقعی harness هستند. تست executor فقط تعداد فراخوانی callbackهای mock را می‌سنجد. persistence واقعی draft، ردیف pending-action، رویداد تقویم، تحویل صف worker و notification **مشاهده نشده‌اند**؛ نباید صفر تلقی شوند.
- role، مالکیت/workspace، version optimistic، idempotency، replay/concurrency تأیید، verification ناموفق و expiry واقعی همچنان به تست persistence ایزوله نیاز دارند. کنترل‌های موجود عمداً تغییر داده نشدند، اما این اجرا invariantهای زمان اجرا را اثبات نمی‌کند.
- preflight/replay مکالمه با provider، اختلاف اولین نوبت و replay زنده انجام نشده‌اند؛ بنچمارک router جایگزین آن نیست. فایل‌های integration موجود عبارت‌اند از `schedule.test.ts`، `schedule-replan.test.ts`، `schedule-triggers.test.ts` و `my-work-scheduling.test.ts`؛ هیچ‌کدام اجرا نشدند.
- پوشش صریح همهٔ ریزحالت‌های درخواستی planner (از جمله adjacency، buffer، نیمه‌شب محلی، slot گذشته، سقف روزانه، تفکیک deadline نرم/سخت، هویت lock و prerequisite حل‌نشده) در این فاز به‌طور کامل تأیید نشده است. تست‌های موجود در مخزن اجرا شدند، اما این گزارش ادعای پوشش تک‌تک موارد یا رفع تفاوت‌های گستردهٔ policy را ندارد.
- آمادگی انتشار/پذیرش فاز ۱ **مسدود** می‌ماند تا محیط Prisma/DB/worker ایزوله و تأییدشده امکان typecheck/build و آزمون‌های ایمنی integration را فراهم کند. هیچ schema، migration، lockfile/dependency، قرارداد عمومی، frontend، provider یا بازطراحی scheduling engine تغییر نکرد.

## بازگشت تغییرات

پیش از commit، diff جاری بازبینی شود. اگر این patch پس از commit نیاز به بازگشت داشت، روی همین شاخه از `git revert <Phase-1-commit>` استفاده شود؛ شواهد baseline قرمز این گزارش حفظ شود. چون schema تغییری نکرده، rollback به migration دیتابیس نیاز ندارد.
