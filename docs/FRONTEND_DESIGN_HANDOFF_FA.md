# تحویل طراحی و پیاده‌سازی Frontend — NEXORA

## جهت طراحی
- Light Premium با زمینه خنثی `#F7F8FA`
- سطح سفید، مرزهای ظریف، سایه بسیار کم
- رنگ اصلی Indigo `#625CF5`
- تایپوگرافی فشرده و خوانا، کارت‌های ساده و اطلاعات واقعی
- طراحی Responsive و سازگار با تم تاریک موجود

## مراجع طراحی
فریم‌های SVG قابل ویرایش در `apps/web/design-reference/` قرار دارند: Dashboard، My Tasks، Calendar، Project Board، AI Assistant و Team. این‌ها فایل‌های SVG برداری برای Import در Figma هستند و فایل بومی `.fig` نیستند.

## پیاده‌سازی این نسخه
- App shell، Sidebar و Topbar به سبک جدید بازطراحی شده‌اند.
- Dashboard به API واقعی Dashboard و Tasks متصل است.
- Projects به endpoint فهرست پروژه‌ها متصل است.
- Project detail به endpoint جزئیات پروژه متصل است.
- Team به Workspace و Members متصل است.
- AI Assistant از endpoint استریم مکالمه موجود استفاده می‌کند.
- مسیرهای Tasks و Calendar و صفحات قدیمی Goals/Settings/Auth حفظ شده‌اند.
- Documents، Automation و Analytics فعلاً صفحات پایه/placeholder هستند؛ تکمیل UI و اتصال داده آن‌ها در مرحله بعد لازم است.

## نکات اجرایی
از ریشه پروژه `npm ci` و سپس `npm run dev:web` را اجرا کنید. برای اجرای مستقل وب: `npm --prefix apps/web run dev`. برای بررسی: `npm run typecheck:web`.

Node محیط ساخت در زمان تهیه بسته 22.16.0 بود، درحالی‌که package پروژه Node >=22.22.2 می‌خواهد. نصب وابستگی‌ها در این محیط به Timeout خورد؛ بنابراین Build و Type Check کامل تأیید نشده‌اند.

## داده‌ها
Dashboard، Tasks، Projects، Team و AI از API استفاده می‌کنند. اعداد و نمونه‌های تزئینی ثابت به‌عنوان داده واقعی نمایش داده نشده‌اند. برای بخش‌هایی که API یا UI آن هنوز آماده نیست، وضعیت خالی/پیام راهنما نشان داده می‌شود.
