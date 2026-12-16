# شروع سریع نسخه Phase 9 — NEXORA

این ZIP شامل فاز اول اصلاحات ظاهری Hybrid و اجباری‌شدن Provider واقعی AI است.

## ۱) آماده‌سازی

در PowerShell:

```powershell
cd C:\Users\hp\Desktop\chat-nexora\nexora
Copy-Item apps\api\.env.example apps\api\.env
```

اگر فایل `.env` از قبل داری، آن را overwrite نکن؛ فقط مقادیر لازم را در همان فایل تنظیم کن.

## ۲) تنظیم API Key (اجباری)

فایل `apps/api/.env` را باز کن و این موارد را تکمیل کن:

```env
AI_PROVIDER=groq
GROQ_API_KEY=کلید_واقعی_خودت
GROQ_BASE_URL=https://api.groq.com/openai/v1
AI_MODEL=openai/gpt-oss-120b
```

کلید Groq را از این آدرس بساز: https://console.groq.com/keys

اگر Provider دیگری می‌خواهی، `AI_PROVIDER` و کلید متناظر آن را با هم تغییر بده. کلید را در فایل‌های فرانت‌اند، چت، Git یا ZIP عمومی قرار نده.

## ۳) اجرای دیتابیس و API

ترمینال اول:

```powershell
cd C:\Users\hp\Desktop\chat-nexora\nexora
docker compose up -d
cd apps\api
npm ci
npx prisma migrate deploy
npx prisma generate
npm run dev
```

## ۴) اجرای وب

ترمینال دوم:

```powershell
cd C:\Users\hp\Desktop\chat-nexora\nexora\apps\web
npm ci
npm run dev
```

وب در `http://localhost:3000` و API به‌صورت پیش‌فرض در پورت `4000` اجرا می‌شود.

## ۵) نکته مهم این نسخه

- Provider واقعی و کلید متناظر آن برای اجرای API در development و production الزامی است.
- Mock فقط برای تست‌های خودکار در `NODE_ENV=test` مجاز است.
- این مرحله کلید سراسری سمت سرور را اجباری می‌کند. پنل ثبت و نگهداری رمزگذاری‌شده API Key شخصی هر کاربر هنوز پیاده‌سازی نشده و در فاز بعدی انجام می‌شود.
- در این محیط امکان اجرای کامل build/test فراهم نشد؛ بنابراین قبل از merge یا deployment، دستورات typecheck و test را اجرا کن.
