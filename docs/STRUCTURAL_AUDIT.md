# Структурний аудит MapFix (8 грудня 2026)

Перевірка «чи немає ще таких факапів, як egress». Джерела: код на гілці `cursor/supabase-egress-cache-750e`, живий RLS у проєкті `ckjnslghayotuxyrihcu`, peer-скан гарячого шляху, `docs/AUDIT.md`.

## Вердикт

Головний клас помилки — **ціна одного хіта × боти/сесії**, не «мало користувачів». Після кешу й slim-колонок публічна карта вже не повинна з’їдати Free-план тим самим способом. Але лишились шляхи того ж класу (повний каталог, часті записи, адмін-sync усіх рядків) і ризики безпеки/процесу.

Правила, щоб агенти більше не переписували платформу «наосліп»: `AGENTS.md`, `docs/PLATFORM_GUARDRAILS.md`.

## P0 — закрити найближчим часом

| # | Ризик | Доказ | Що робити |
|---|--------|--------|-----------|
| 1 | `POST /api/locations/:id/view` і `/click` тягнули `readData()` = `select *` усіх локацій | `server.js` (було); peer hot-path | Виправлено: `readPublicData` / один рядок |
| 1a | Перший фікс view upsert-ив slim-проєкцію → `toDbRow` міг затерти photos/reviews/schedule | Architecture risk audit + `toDbRow` | Виправлено: `incrementLocationViews` оновлює лише колонку `views` |
| 1b | Кожен cold start Vercel викликав `backfillRelationalTables()` → знову `select *` усіх локацій | `server.js` гілка `VERCEL`; CEO memo | Виправлено: на Vercel backfill лише з `MAPFIX_RUN_RELATIONAL_BACKFILL=1` |
| 2 | `writeData` на адмін-збереження знову upsert-ить **усі** локації; при збої читання може взяти старий `data.json` (менше рядків) і записати вгору | `server.js` `writeData`; CEO memo | Точкові upsert; порожнє/помилкове читання Supabase — **не** sync назад у базу |
| 3 | Heartbeat кожні 30 с: `readPresence` + `saveAppState` | `mf-analytics.js`, `analytics.js` `touchPresence` | Підняти інтервал (напр. 2–5 хв) або писати presence рідше / batch |
| 4 | Anon досі має `SELECT` на колонку `reviews` (JSONB) у `locations` | Живі `column_privileges` | Нова міграція: прибрати `reviews` (і зайве) з GRANT для anon; картка бере відгуки через сервер |

## P1 — важливо, не блокує сьогодні

| # | Ризик | Доказ | Що робити |
|---|--------|--------|-----------|
| 5 | На miss `/api/data` ще й повний `catalog_clicks` + overlay `location_services` | `catalog-clicks-store.js`, `relational-store.js` | Кешувати кліки разом із каталогом; overlay цін не на кожен miss |
| 6 | `register.html` б’є `/api/data?t=` + `cache: 'no-store'` | `public/register.html` | Брати з `/api/data` без bust або окремий тонкий ендпоінт категорій |
| 7 | Rate limit лише в пам’яті ізолята; HTML/`/api/data` без ліміту для «звичайних» UA | `rate-limit.js`, `bot-guard.js` | Ок для поточного розміру; при рості — shared limit (Upstash) |
| 8 | `product_analytics` RMW на кожен page view | `analytics.js` `trackPageView` | Агрегувати в пам’яті / рідше flush |
| 9 | Free без щоденних бекапів Supabase | AUDIT + Billing | Поки Pro — увімкнути; інакше `docs/BACKUP.md` за розкладом |
| 10 | `sync_database.sql` / старі `005`/`013` знову відкривають RLS | AUDIT, `AGENTS.md` | Ніколи не ганяти їх на прод після 029; README уже попереджає |

## P2 — свідомо пізніше

- Розпил `server.js` / великого клієнтського бандлу — лише разом із задачею на конкретний маршрут.
- Спільний Redis rate limit, черги, мікросервіси — не потрібні при ~сотнях карток.
- Storage egress на фото карток — окремий лічильник; не в денному бюджеті `budgetedFetch`.

## Що вже добре (не ламати)

- RLS 029 на проді: `locations_public_select` (`deleted_at IS NULL`), service_role для запису.
- Публічна карта: `MAP_LOCATION_COLUMNS`, Runtime Cache ~12 хв, CDN `s-maxage=720`, bot-guard, бюджет 500 МБ/день.
- Браузер не ходить у Supabase з service role.

## Індустрійний мінімум (для цього етапу)

1. Read path ≠ write path.
2. Кеш хвилинами між ізолятами + CDN.
3. Бюджет і алерт egress у продукті.
4. Defense in depth (RLS навіть «через Node»).
5. Найменший merge, що дає 80% економії — не «перепис платформи».

## Peer-перевірка

- Hot-path cost scan: підтвердив view/click `readData`, heartbeat 30 с, admin full sync, crawler HTML без ліміту на allowlist.
- CEO architecture memo: оцінка 6/10; пріоритет — прибрати boot backfill, не sync-ити `data.json` угору при збої, не повертати `no-store` на `/api/data`, не різати моноліт «заради порядку».
- Architecture risk audit: критично — не upsert-ити проекцію; далі P0 аналітика JSON RMW, `readData` на search/auth, poisoning `catalog_clicks`, egress budget що ріже логін, ops/health без auth, Places без per-user квоти.

Повторювати цей зріз після великих PR на гарячий шлях і перед поверненням з Pro на Free.
