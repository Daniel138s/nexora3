# دستورهای واقعی پروژه — استخراج‌شده در فاز ۰

> **گزارش عامل**. منابع: `package.json` ریشه، `apps/api/package.json`، `apps/web/package.json`، `.github/workflows/ci.yml`، `apps/api/vitest.config.ts`، `apps/web/vitest.config.ts`، `apps/api/prisma.config.ts`.
> فقط نام متغیرهای محیطی آمده؛ هیچ مقدار/رازی ثبت نشده. دستورهایی که به سرویس زنده یا مدل واقعی وصل می‌شوند در این ممیزی اجرا نمی‌شوند مگر با مرزبندی کنترل‌شدهٔ فاز مربوط.

## محیط و نسخه‌ها

| موضوع | مقدار |
|---|---|
| Node لازم | `>=22.22.2` (هر سه `engines`)؛ `.nvmrc` و CI روی `22.22.2` |
| Node/npm محیط فعلی | `v22.22.3` / `10.9.8` |
| Package manager | npm (فیلد `packageManager` تعریف نشده؛ دو lockfile با `lockfileVersion: 3`) |
| Lockfileها | `apps/api/package-lock.json`، `apps/web/package-lock.json` — **ریشه lockfile ندارد** |
| نصب frozen | جدا برای هر اپ: `npm ci --prefix apps/api` و `npm ci --prefix apps/web` (همین ترتیب در CI) |

## ریشه ریپو (`npm run …`)

| دستور | معادل / توضیح |
|---|---|
| `dev:api` | `npm --prefix apps/api run dev` |
| `dev:web` | `npm --prefix apps/web run dev` |
| `dev:worker` | `npm --prefix apps/api run dev:worker` |
| `dev:scheduler` | `npm --prefix apps/api run dev:scheduler` |
| `build` | build API سپس build وب |
| `build:api` / `build:web` | `npm --prefix apps/api run build` / `… apps/web …` |
| `typecheck` | typecheck API سپس وب |
| `typecheck:api` / `typecheck:web` | جداگانه |
| `test` | = `test:api` |
| `test:api` | `npm --prefix apps/api test` |
| `test:web:smoke` | `npm --prefix apps/web run test:smoke` — در CI پس از بالا آمدن API اجرا می‌شود |
| `db:generate` / `db:deploy` / `db:studio` / `db:validate` | روی API |
| `ai:benchmark:semantic` / `ai:benchmark:conversation` / `ai:baseline` / `ai:pricing:check` | اسکریپت‌های API (برخی وابسته به Provider واقعی → در ممیزی NOT RUN مگر با کنترل مرز Provider) |

## apps/api (`npm --prefix apps/api run …` یا داخل پوشه)

| دستور | توضیح |
|---|---|
| `dev` | `tsx watch --env-file-if-exists=.env src/server.ts` |
| `dev:worker` / `dev:scheduler` | `tsx watch … src/worker.ts` / `src/scheduler.ts` |
| `start` / `start:worker` / `start:scheduler` | اجرای نسخه بیلدشده `dist/server.js` / `dist/worker.js` / `dist/scheduler.js` |
| `build` | `prisma generate && tsc --project ./tsconfig.build.json` |
| `typecheck` | `prisma generate && tsc --project ./tsconfig.json --noEmit` |
| `test` | `prisma generate && vitest run --config ./vitest.config.ts` |
| `test:unit` | `prisma generate && vitest run --config ./vitest.config.ts tests/unit src` |
| `test:integration` | `prisma generate && vitest run --config ./vitest.config.ts tests/integration` |
| `test:watch` | vitest در حالت watch |
| `db:generate` / `db:migrate` / `db:deploy` / `db:studio` / `db:validate` | `prisma generate` / `migrate dev` / `migrate deploy` / `studio` / `validate --schema ./prisma/schema.prisma` |
| `ai:diagnose` / `ai:diagnose:tools` | اسکریپت‌های تشخیص GapGPT/ابزار (وابسته به Provider) |
| `ai:benchmark:intent` / `:semantic` / `:conversation` / `:conversation:routing` / `:memory` / `:stress` | بنچمارک‌های API |
| `ai:baseline` / `ai:pricing:check` / `ai:context:check` | اسکریپت‌های هزینه/قیمت/کانتکست |

متغیرهای محیطی تست (فقط نام، از کانفیگ‌ها و CI): `NODE_ENV`، `DATABASE_URL`، `TEST_DATABASE_URL`، `JWT_ACCESS_SECRET`، `AI_PROVIDER`، `LOG_LEVEL`، `ENFORCE_PLAN_LIMITS`، `API_ORIGIN`، `TEST_API_ORIGIN`، (و در اجرای عادی API: `GAPGPT_API_KEY` و بقیه طبق `.env.example` — در خروجی ممیزی مقدار هیچ‌کدام ثبت نمی‌شود).

نکته‌های مهم کانفیگ تست API: نام دیتابیس تست باید شامل «test» باشد وگرنه Vitest قبل از اجرا خطا می‌دهد؛ `AI_PROVIDER=mock` ثابت است و کلید Provider واقعی از env تست حذف می‌شود؛ فایل‌ها سریال اجرا می‌شوند (`fileParallelism:false`، `maxWorkers:1`).

## apps/web

| دستور | توضیح |
|---|---|
| `dev` | `next dev` |
| `build` | `next build` |
| `start` | `next start` |
| `typecheck` | `tsc --noEmit` |
| `test:smoke` | `vitest run` (jsdom؛ include فقط `tests/**/*.test.tsx`) |

## ترتیب رسمی CI (`.github/workflows/ci.yml`)

1. `npm ci --prefix apps/api`
2. `npm ci --prefix apps/web`
3. `npm run db:generate`
4. `npm run typecheck`
5. `npm run test:api` (با Postgres سرویسی `nexora_test`)
6. بالا آوردن API و polling روی `/api/v1/health/ready`
7. `npm run test:web:smoke`
8. `npm run build:api`
9. `npm run build:web`

## چیزهایی که وجود ندارند (NOT RUN، نه PASS)

| مورد | شواهد |
|---|---|
| `lint` | هیچ اسکریپت lint و کانفیگ ESLint در ریشه/API/Web نیست |
| Playwright / مرورگر واقعی | هیچ کانفیگ یا اسکریپت E2E مرورگری نیست؛ تست وب فقط jsdom است |
| تست مرورگر در فاز ۴ | اگر لازم شد باید جدا و با قرارداد مشخص اضافه شود؛ کانفیگ فعلی آن را پوشش نمی‌دهد |


## پیوست فاز ۶ — دستورهای واقعی اجراشده در ممیزی (گردآوری از گزارش‌های فازها)

- نصب: `npm ci --prefix apps/api` و `npm ci --prefix apps/web` (exit 0)
- DB تست: PGlite socket روی `:5433` (`/tmp/repro/pg/serve.mjs`)؛ متغیرها فقط dummy لوکال (`DATABASE_URL=...@127.0.0.1:5433/nexora` با هشدار `***` در خروجی‌ها)
- لیمیتیت یونیت: `SKIP_DB_MIGRATE=1 DATABASE_POOL_MAX=1` + اجرای مستقیم vitest (چون `prisma generate` رسمی BLOCKED بود — `phase1.md`)
- سوئیت‌های وب: `npx vitest run tests/phase4-r62-head-audit.test.tsx` (فاز ۴/۵)، `npx tsc --noEmit` در `apps/web`
- ماتریس/سناریوهای زنده: اسکریپت‌های `/tmp/repro/phase4-matrix.mjs`، `phase4-matrix2.mjs`، `phase4-worker.mjs`، `phase5-scenarios.mjs`، `phase5-greeting.mjs` علیه API لوکال `:4000` + فیک Provider روی `:4555`
- استخراج رجیستری: `npx tsx /tmp/repro/dump-tools.mts` (فقط خواندن `toolDefinitions()`)
- همه دستورها روی HEAD قفل‌شده `a822fd7` و بدون merge/push/deploy اجرا شدند؛ خروجی هر اجرا در `logs/phase*.log` است.
