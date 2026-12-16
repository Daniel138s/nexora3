# گزارش تکمیل فرانت‌اند NEXORA — نسخه 10

## مبنای کار
این مرحله روی سورس واقعی NEXORA Frontend Design Implementation (نسخه 9 تحویلی) انجام شده است. ساختار احراز هویت، API client، React Query، Sidebar، Topbar، تم و صفحات قبلی حفظ شده‌اند.

## تغییرات این مرحله

### 1. Project Details واقعی
- اتصال مستقیم به `GET /projects/:id/timeline`.
- نمایش اطلاعات پروژه و وضعیت آن.
- نمایش درصد پیشرفت و شمار وظایف از پاسخ واقعی API.
- نمایش Milestoneها، وظایف، مسئول هر وظیفه، اولویت و تاریخ تحویل.
- نمایش خلاصه وضعیت وظایف و تعداد وابستگی‌ها.
- حالت‌های Loading و Error و Empty در نظر گرفته شده‌اند.

### 2. Documents Workspace
- فهرست اسناد با جستجوی سروری از `GET /documents`.
- مشاهده جزئیات سند از `GET /documents/:id`.
- ایجاد سند از `POST /documents`.
- ویرایش سند از `PATCH /documents/:id`.
- آرشیو سند از `PATCH /documents/:id`.
- نمایش تعداد Revisionها و زمان آخرین ویرایش.
- محتوای ویرایشگر در این نسخه متن ساده داخل JSON سند است؛ Rich Text Editor و همکاری هم‌زمان هنوز پیاده‌سازی نشده‌اند.

### 3. Automation Workspace
- فهرست Workflowها از `GET /workflows`.
- ساخت Workflow با Trigger و Actionهای پشتیبانی‌شده در Backend.
- فعال/متوقف کردن Workflow با `PATCH /workflows/:id`.
- مشاهده Execution History از `GET /workflows/:id/runs`.
- گزینه‌های فرم به Schema فعلی Backend محدود شده‌اند؛ Visual Node Builder و شرط‌ساز پیشرفته در این مرحله ادعا نمی‌شوند.

### 4. Layout
- افزایش عرض محتوای دسکتاپ تا 1480px برای نزدیک‌تر شدن به فریم‌های طراحی 1440px.
- حفظ Breakpointها و Sidebar موبایل قبلی.

## محدودیت‌های باقی‌مانده
- Analytics هنوز به endpoint تجمیعی واقعی نیاز دارد.
- Calendar در این مرحله بازطراحی کامل نشده است.
- Kanban drag-and-drop و Gantt بصری هنوز ساخته نشده‌اند؛ Project Details اکنون Timeline API را به‌شکل فهرست زمان‌بندی‌شده نمایش می‌دهد.
- Documents هنوز Rich Text نیست.
- Workflow Builder گرافیکی هنوز وجود ندارد.
- تست مرورگر و Build نهایی باید روی Node حداقل 22.22.2 اجرا شوند.

## بررسی فنی
در محیط ساخت موجود Node v22.16.0 است، درحالی‌که package پروژه حداقل Node `>=22.22.2` می‌خواهد. نصب وابستگی‌ها و اجرای Build کامل در این محیط تأیید نشده است. هیچ ادعایی مبنی بر تست Production یا اتصال سرویس‌های خارجی در این نسخه وجود ندارد.

## دستورهای بررسی
از ریشه پروژه:

```bash
node --version
npm ci --prefix apps/api
npm ci --prefix apps/web
npm run typecheck
npm run test:api
npm run test:web:smoke
npm run build
```

برای Migration دیتابیس، ابتدا Backup بگیرید و روی دیتابیس آزمایشی اجرا کنید.
