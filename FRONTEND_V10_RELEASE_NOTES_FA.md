# NEXORA — تحویل تکمیلی Frontend v10

این نسخه بر اساس آرشیو واقعی NEXORA_Frontend_Design_Implementation.zip ساخته شده است و Backend و قابلیت‌های قبلی را جایگزین نمی‌کند.

## تغییرات اصلی
- Project Details از حالت توضیح ثابت خارج شد و اطلاعات پروژه، Milestoneها، وظایف، وابستگی‌ها و خلاصه پیشرفت را از API تایم‌لاین پروژه دریافت می‌کند.
- Documents به کتابخانه واقعی Workspace تبدیل شد: جستجو، انتخاب، مشاهده، ایجاد، ویرایش و آرشیو با API موجود.
- Automation به صفحه مدیریت Workflow تبدیل شد: فهرست، ایجاد Workflow با Trigger/Actionهای مجاز Backend، فعال/متوقف کردن و مشاهده Run History.
- عرض محتوای دسکتاپ برای استفاده بهتر از فریم 1440px به 1480px افزایش یافت؛ ناوبری موبایل و RTL موجود حفظ شده‌اند.

## APIهای مورد استفاده
- `GET /projects/:id/timeline`
- `GET /documents`, `GET /documents/:id`, `POST /documents`, `PATCH /documents/:id`
- `GET /workflows`, `POST /workflows`, `PATCH /workflows/:id`, `GET /workflows/:id/runs`

## مواردی که هنوز تکمیل نیستند
- Rich Text / collaborative editing برای Documents
- Visual Workflow Builder، شرط‌ساز کامل و نمایش جزئیات اجرای هر Action
- Gantt بصری و drag-and-drop برای Kanban
- Analytics تجمیعی متصل به endpoint واقعی
- بازطراحی کامل تقویم و تست‌های بصری Responsive

## اعتبارسنجی
چهار فایل تغییرکرده با TypeScript Parser بررسی شدند و خطای نحوی نداشتند. نصب کامل وابستگی‌های Frontend در محیط اجرا به Timeout خورد؛ Node موجود v22.16.0 است، درحالی‌که پروژه حداقل v22.22.2 می‌خواهد. بنابراین `tsc --noEmit`، Vitest و Next.js Production Build تأیید نشده‌اند.

## راه‌اندازی
Node.js نسخه 22.22.2 یا جدیدتر نصب کنید، سپس از ریشه پروژه:

```bash
npm ci --prefix apps/api
npm ci --prefix apps/web
npm run typecheck
npm run test:api
npm run test:web:smoke
npm run build
```

قبل از Migration دیتابیس موجود Backup تهیه کنید و ابتدا روی دیتابیس آزمایشی تست کنید.
