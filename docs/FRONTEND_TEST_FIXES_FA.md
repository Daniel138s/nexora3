# رفع خطاهای تست فرانت‌اند NEXORA

این راهنما بر اساس خروجی اجرای واقعی پروژه در ویندوز تهیه شده است.

## اصلاحات این نسخه

1. در `apps/web/src/app/(app)/admin/page.tsx` شرط نمایش `metadata` صریح شده است تا مقدار `unknown` مستقیماً به‌عنوان `ReactNode` استفاده نشود.
2. در `apps/web/tests/auth-client.test.tsx` نوع `LockGrantedCallback` با پارامتر Generic برابر `unknown` تعریف شده است.
3. در `apps/web/src/app/layout.tsx` ویژگی اشتباه `data-scll-behavior` به `data-scroll-behavior` اصلاح شده تا هشدار Next.js رفع شود.

## علت ECONNREFUSED

تست `tests/pages.test.tsx` از API واقعی روی `http://localhost:4000` استفاده می‌کند. اگر API روشن نباشد، درخواست‌های `/auth/refresh` و تست‌ها با `ECONNREFUSED` شکست می‌خورند. دریافت HTTP 200 برای صفحات Next.js به معنی روشن بودن API نیست.

## راه‌اندازی صحیح در ویندوز

از ریشه مخزن (`nexora`) سه ترمینال جدا باز کنید.

### ترمینال ۱: API

در `apps/api/.env` مقدار Provider و کلید آن باید با هم سازگار باشند. برای نمونه، اگر Gemini انتخاب شده است:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=YOUR_REAL_KEY
```

کلید واقعی را در مخزن یا پیام عمومی قرار ندهید. سپس از ریشه مخزن اجرا کنید:

```powershell
npm run dev:api
```

قبل از ادامه، باید پیام شروع API و پورت 4000 را ببینید. اگر API با خطای env متوقف شود، تست وب را اجرا نکنید.

### ترمینال ۲: وب

```powershell
npm run dev:web
```

سایت روی `http://localhost:3000` باز می‌شود. خطای Proxy به پورت 4000 تا وقتی API روشن نباشد طبیعی است و باید با روشن‌شدن API برطرف شود.

### ترمینال ۳: Typecheck و تست

از ریشه مخزن اجرا کنید:

```powershell
npm run typecheck:web
npm run test:web:smoke
npm run build:web
```

تست Smoke صفحات، کاربر آزمایشی می‌سازد و مسیر برنامه‌ریزی AI را فراخوانی می‌کند؛ بنابراین به API و تنظیمات Provider معتبر نیاز دارد و ممکن است مصرف API ایجاد کند.

## نکته درباره npm ci

`npm ci --prefix apps/web` را از ریشه مخزن (`nexora`) اجرا کنید، نه درحالی‌که Current Directory از قبل `apps/web` است. اگر داخل `apps/web` هستید، دستور صحیح `npm ci` است.
