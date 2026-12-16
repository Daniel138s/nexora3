# NEXORA v18.58.1 — اصلاحات فرانت‌اند

## اصلاحات
- رفع سلکتور نامعتبر CSS در `product-refresh-v19.css` که باعث خطای 500 در اجرای Next.js می‌شد.
- افزودن `QueryClientProvider` به تست پوسته برنامه برای رفع خطای `No QueryClient set`.
- افزودن پیوند قابل‌دسترسی «Invite teammates» برای مدیر/مالک فضای کاری.
- انتقال مسیر Settings به بخش More در ناوبری سایدبار.
- به‌روزرسانی تست ناوبری برای بررسی ساختار واقعی سایدبار و منوی More.

## راه‌اندازی
از Node.js نسخه `22.22.2` یا بالاتر استفاده کنید. در ریشه پروژه: `npm ci`

ترمینال اول: `npm run dev:api` (پس از آماده بودن PostgreSQL و فایل `.env`)
ترمینال دوم: `npm run dev:web`

برای تست smoke، API باید روی `http://localhost:4000` در حال اجرا باشد: `npm run test:web:smoke`

برای بررسی مستقل فرانت‌اند: `npm run typecheck:web` و `npm run build:web`.
