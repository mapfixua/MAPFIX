# Архітектура Mapfix

Локальна карта майстрів Коцюбинського. Один процес Express, одна база Supabase, викладка на Vercel. Окремих сервісів, черг і шардів немає і для цього етапу не треба.

## Структура

| Шлях | Навіщо |
| --- | --- |
| `server.js` | Маршрути сторінок, API, сесія, каталог, claim, адмінка |
| `api/index.js` | Точка входу Vercel, реекспорт `server.js` |
| `public/` | HTML, CSS, карта (`js/mapfix-app.js`), аналітика браузера (`mf-analytics.js`) |
| `supabase/migrations/` | Схема по порядку. Жива база змінюється лише руками в SQL Editor |
| `supabaseClient.js` | Клієнт service role; anon лише якщо секрет не заданий |
| `analytics.js`, `analytics-events.js` | Лічильники і журнал подій. `mf_notrack` відсікається до запису |
| `routes/auth.js`, `routes/places-v2-admin.js` | OTP/OAuth і черга імпорту місць |
| `security-headers.js`, `request-guard.js`, `http-errors.js` | Заголовки, обрізання тіла, логи без стеку у відповіді |
| `scripts/export-data.js` | Ручний бекап таблиць |

`vercel.json` перелічує файли, які потрапляють у функцію. Новий `require` на верхньому рівні треба додати в `includeFiles`, інакше прод не знайде модуль.

## Потік даних

1. Браузер відкриває `/` або `/p/:id`. Сервер читає локації й каталог з **кешем ~12 хв** (памʼять процесу + Vercel Runtime Cache `public-catalog-v1`) і CDN `s-maxage=720`. Публічний шлях бере вузькі колонки (`MAP_LOCATION_COLUMNS`), не `select *`. Якщо бази немає або денний бюджет egress вичерпано — `data.json` / остання копія.
2. Карта добирає точки з `GET /api/data` (той самий кеш). У відповіді немає телефонів акаунтів і службових полів кошика. Телефон на картці майстра лишається: це публічний контакт. Картка — один рядок (`/api/locations/:id`).
3. Пошук: браузер шле текст на `POST /api/search-ai`, сервер зіставляє його з каталогом.
4. Реєстрація, вхід, claim, профіль майстра пишуться в Supabase від імені service role. Сесія — HMAC-cookie `mapfix_auth` (httpOnly, 7 днів). Роль у токені перевіряє сервер; адмінка не довіряє прихованим полям форми.
5. Аналітика: `mf-analytics.js` шле події на `/api/analytics/*`. `?notrack=1` ставить cookie `mf_notrack`, і сервер не вставляє рядок. Адмінка вмикає цей прапорець сама.
6. Ранковий cron Vercel б’є в `/api/ops/hourly` (зведення за вчора за Києвом).

Браузер у Supabase напряму не ходить. Data API все одно відкритий ключем anon, тому права тримає RLS, а не лише Express.

## Змінні середовища

Значень тут немає. Усі секрети лише в Vercel і в локальному `.env`, який не в git.

| Змінна | Навіщо |
| --- | --- |
| `SUPABASE_URL` | Адреса проєкту. `VITE_SUPABASE_URL` — стара назва того самого |
| `SUPABASE_SERVICE_ROLE_KEY` | Запис у таблиці з RLS. Не в браузер |
| `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` | Запасний ключ, якщо service role не заданий. Для прода недостатній |
| `JWT_SECRET` | Підпис cookie входу |
| `ANALYTICS_SESSION_PEPPER` | Сіль хеша ідентифікатора візиту |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | Бот `@Mapfix_auth_bot` |
| `PUBLIC_BASE_URL` | Посилання в листах і кнопках бота |
| `CRON_SECRET` | Хто має право викликати `/api/ops/hourly` |
| `GOOGLE_PLACES_API_KEY`, `GEMINI_API_KEY` | Імпорт місць і підказка пошуку. Без них пошук лишається на каталозі |
| `GOOGLE_CLIENT_ID`, `APPLE_CLIENT_ID` | Необов’язковий вхід |
| `RESEND_API_KEY`, `RESET_EMAIL_FROM`, `ADMIN_ALERT_EMAIL` | Листи скидання пароля і дайджест |
| `DATABASE_URL` | Лише для `npm run db:sync` з комп’ютера. На Vercel не потрібен |

## Вартість і обмеження

- Денний бюджет читань Supabase: 500 МБ (Київ), див. `egress-budget.js` і `docs/handoff-supabase-egress.md`.
- Невідомі скрейпери: `bot-guard.js`. Google / Bing / превʼю посилань не ріжемо.
- Правила агентів перед переписом: `AGENTS.md`, `docs/PLATFORM_GUARDRAILS.md`. Структурний зріз: `docs/STRUCTURAL_AUDIT.md`.

## Де рефакторити пізніше

Не чіпати, поки немає задачі в цьому місці. Рівень C (перепис платформи) — лише після підтвердження власника.

- `server.js` тримає і сторінки, і всю адмінку. Різати файл варто лише разом із тестом на той маршрут, який виносите.
- `writeData` ще вміє sync усіх локацій — адмінські правки мають іти через точкові upsert.
- Heartbeat аналітики (30 с) і RMW `product_analytics` — наступний важіль вартості запису.
- `data.json` дублює Supabase. На Vercel файл лише запасний, запис у нього часто не вдається.
- Роль адміна живе в cookie 7 днів і не перечитується з `users`.
- Ліміт запитів пам’ятає лише один ізолят функції.
- `supabase/sync_database.sql` досі не повна копія міграцій `001`–`029`. Джерело схеми — тека `migrations`. Не ганяти старі `005`/`013` на прод.
- `npm audit` лишає помірне зауваження до `qs` усередині Express 4. Піднімати Express до 5 заради цього не варто, доки немає окремої перевірки всіх форм.
