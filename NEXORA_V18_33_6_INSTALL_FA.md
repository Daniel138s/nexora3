# راهنمای نصب NEXORA v18.33.6

1. از پروژه فعلی Backup بگیر و ZIP جدید را در پوشه‌ای جداگانه Extract کن.
2. از Node.js نسخه `22.22.2` یا بالاتر استفاده کن.
3. فایل `apps/api/.env` فعلی خودت را حفظ کن؛ کلید GapGPT و سایر Secretها را جایگزین یا منتشر نکن.
4. مطمئن شو `TEST_DATABASE_URL` به دیتابیس تست مجزا اشاره می‌کند.
5. از ریشه پروژه اجرا کن:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:deploy
```

این نسخه یک Migration افزایشی برای Preference زمان‌بندی خودکار دارد.

برای اجرای محلی، API و Worker باید در دو ترمینال جداگانه روشن باشند. Worker را با دستور زیر اجرا کن:

```powershell
npm --prefix apps/api run dev:worker
```

## تست‌های هدفمند

```powershell
npm --prefix apps/api test -- --no-file-parallelism tests/integration/my-work-scheduling.test.ts -t "opt-in automatic scheduling for new tasks"
npm --prefix apps/api run typecheck
npm --prefix apps/web run typecheck
```

## تست کامل پیشنهادی

```powershell
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

## فعال‌سازی قابلیت

1. وارد NEXORA شو.
2. به Settings → Planning rules برو.
3. گزینه «زمان‌بندی خودکار وظایف جدید» را فعال کن.
4. مطمئن شو ساعات دسترسی هفتگی و ظرفیت روزانه درست تنظیم شده‌اند.
5. یک Task جدید بساز و پس از پردازش Worker، تقویم و اعلان‌ها را بررسی کن.

این قابلیت به‌صورت پیش‌فرض خاموش است. وقتی فعال شود، فقط وظایف جدید زمان‌بندی می‌شوند؛ بلوک‌های موجود خودکار جابه‌جا نمی‌شوند.
