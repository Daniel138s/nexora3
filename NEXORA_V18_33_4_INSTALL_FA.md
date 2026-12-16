# راهنمای نصب NEXORA v18.33.4

1. از پروژه فعلی یک Backup بگیر و ZIP جدید را در پوشه‌ای جداگانه Extract کن.
2. از Node.js نسخه `22.22.2` یا بالاتر استفاده کن.
3. فایل `.env` فعلی خودت را در ریشه `apps/api` حفظ کن؛ Secretها را از ZIP یا نمونه‌ها جایگزین نکن.
4. مطمئن شو `TEST_DATABASE_URL` به دیتابیس تست مجزا اشاره می‌کند.
5. از ریشه پروژه اجرا کن:

```powershell
npm --prefix apps/api ci
npm --prefix apps/web ci
npm --prefix apps/api run db:generate
npm --prefix apps/api run db:deploy
```

در این Hotfix Migration جدیدی وجود ندارد؛ دستور deploy فقط وضعیت Migrationهای موجود را بررسی می‌کند.

## تست Backend

```powershell
npm --prefix apps/api test -- --no-file-parallelism tests/integration/tasks.test.ts
npm --prefix apps/api run typecheck
npm --prefix apps/api run build
```

## تست دستی

- یک Task بساز و از GET `/api/v1/tasks` لیستش را بخوان.
- یک Project بساز و Task را به آن متصل کن؛ در فهرست باید Project نمایش داده شود.
- یک Task وابسته بساز؛ حذف Prerequisite باید با `TASK_HAS_DEPENDENTS` رد شود و عنوان Task وابسته در پیام Conflict بیاید.
- با کاربر دوم، جزئیات Task کاربر اول را درخواست کن؛ باید 404 دریافت شود و فهرست کاربر دوم شامل آن Task نباشد.

این نسخه هیچ Migration، تغییر Frontend یا وابستگی جدیدی ندارد.
