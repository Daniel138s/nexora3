# Round 6.2 — Closure (v16)

## نتیجه: **چهار سناریوی مستقل GREEN؛ R6.2 همچنان بدون PASS (موارد NOT RUN)**

## ۱) HEAD
| | |
|---|---|
| HEAD اولیه | `e10ba81` (مطابق بریف) |
| HEAD نهایی | کامیت همین گزارش |
| working tree | پاک پس از کامیت |

توجه: سندباکس در طول مرحله یک‌بار به اسنپشات قدیمی برگشت و commit محلی قبلی
(`4b81eea`) از git خارج شد؛ شاخه به `origin` (`e10ba81`) بازگردانده و مجموعه تست
با محتوای کامل‌تر بازسازی شد.

## ۲) فایل‌ها
| فایل | وضعیت |
|---|---|
| `apps/web/tests/assistant-page-closure-independent.test.tsx` | **جدید** (۴ تست) |
| `apps/web/src/components/product/assistant-page.tsx` | **بدون تغییر** (هیچ RED رفتاری اثبات نشد) |
| `docs/ai-quality/round6-2-closure.md` | این گزارش |

هیچ تست قبلی، Manager، Backend، config، dependency یا lockfile تغییر نکرد. هش مرجع
`chat-run-navigation-independent` = `603a7b31…f8435` (بدون تغییر).

## ۳) سناریوها
| # | سناریو | نتیجه |
|---|---|---|
| C1 | دو گفتگوی هم‌زمان (`c1`/`c2`) با دکمه‌های واقعی history؛ delta در پس‌زمینه؛ نمایش فقط پاسخ گفتگوی انتخاب‌شده؛ پایان با ترتیب معکوس؛ ادغام نسخهٔ ذخیره‌شده بدون تکرار؛ پیام دوم در هر دو با همان id و **بدون create جدید**؛ delta دیررس روی ران settled نادیده → PASS |
| C2 | رد شدن POST ساخت: آزاد شدن New Chat/composer، نبود Stop، و ارسال مجدد موفق به `c2` (الگوی `local-audit`: creation rejection → retry) → PASS |
| C3-1 | تغییر workspace در حین ساخت: پنل پاک، ساخت مستقل `c2` در scope دوم، resolve دیرهنگام `c1` پذیرفته نشد و درخواستی به `c1` نرفت → PASS |
| C3-2 | تغییر user در حین streaming: پنل پاک، composer خالی، بدون Stop، بدون پذیرش id قبلی → PASS |

## ۴) RED / GREEN
هیچ RED رفتاری روی نسخهٔ دست‌نخورده پیدا نشد؛ بنابراین هیچ اصلاحی در محصول انجام نشد.
خطاهای رفع‌شده صرفاً fixture بودند: نبود `actions`/`toolsUsed` در پیام ذخیره‌شده
(`TypeError`)، و انتظار غیرواقعی «delta روی ران settled» که در تست اصلاح شد (رفتار
صفحه درست بود).

## ۵) شمارش
| دستور | نتیجه |
|---|---|
| تست جدید (تنها) | 4 passed / 0 failed |
| `tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| کل suite وب | ۷۸ passed / ۱۴ skipped؛ ۱ فایل **BLOCKED** (`tests/pages.test.tsx`, `ECONNREFUSED :4000`) |
| Browser E2E | **NOT RUN** (بدون باینری مرورگر، جدا از jsdom) |

## ۶) موارد NOT RUN
- ادامهٔ پاسخ A بعد از Stop کردن B با بازگشت به A و **ارسال مجدد B** (نسخهٔ S4 فاز دوم
  فقط Stop و delta دیررس را پوشش می‌دهد).
- خطای دیرهنگام یک گفتگو هنگام داشتن draft در گفتگوی دیگر.
- بازگشت به صفحه **پیش از** دریافت conversationId و سپس resolve (نسخهٔ S5a فاز دوم
  بازگشت پس از resolve را دارد).
- هشدارهای React Query مربوط به `projects`/`documents` در assistant-context (نیازمند
  بررسی لاگ هشدارها؛ در این مرحله اجرا نشد).
- کلیک ردیف قبلی در فاز `preparing` به‌صورت جداگانه (در S1 فاز دوم پوشش جزئی دارد).

## ۷) وضعیت R6.2
**بدون PASS.** S3/S5b و بازگشت پس از رد شدن ساخت GREEN شده‌اند، اما موارد بند ۶ اجرا
نشده‌اند. Gate A همچنان **NO-GO**؛ Stage B و Conversation Intelligence V2 شروع نشده و
Backend تغییر نکرده است. push/merge/deploy انجام نشد.
