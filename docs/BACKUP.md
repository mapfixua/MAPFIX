# Бекапи Mapfix

Проєкт Supabase: `ckjnslghayotuxyrihcu`, регіон `eu-west-1`. План у відповіді API не повертається. Відкрийте Dashboard → **Settings → Billing** і звірте з цим текстом.

За [документацією Supabase](https://supabase.com/docs/guides/platform/backups):

- **Pro, Team, Enterprise** — щоденний бекап. Pro зберігає 7 днів, Team 14, Enterprise до 30. Відновлення: **Database → Backups**. На час відновлення сайт не працює. Це замінює всю базу на стан бекапу.
- **Безкоштовний план** щоденних бекапів не має. Єдиний регулярний спосіб — експорт нижче (або `supabase db dump`, якщо є пароль бази і CLI).
- Point-in-time recovery — платний додаток. Для поточного етапу не потрібен.
- Видалення проєкту знищує і дані, і бекапи Supabase.
- Бекап бази **не містить файлів Storage**. Фото карток лежать у бакеті `location-photos`. Їх цей скрипт не вивантажує.

## Що робити зараз

Раз на тиждень (і перед міграцією `029`) вивантажте таблиці на свій комп’ютер. У середовищі мають бути `SUPABASE_URL` і `SUPABASE_SERVICE_ROLE_KEY`. Ключ не пишіть у команду і не комітьте теку `backups/`.

```bash
npm run backup:export
```

З’явиться `backups/РІК-МІСЯЦЬ-ДЕНЬ-ГОДИНА-ХВИЛИНА/`:

- `manifest.json` — скільки рядків у кожній таблиці
- `*.json` — повна копія, включно з хешами паролів і телефонами
- `*.csv` — те саме для перегляду; у `users.csv` колонок пароля немає

Таблиці: `users`, `provider_profiles`, `locations`, `catalog_snapshots`, `claim_requests`, `service_orders`, `client_favorites`, `location_reviews`, `moderation_reports`, `catalog_clicks`.

Скопіюйте теку собі (диск, інший акаунт). Не кладіть її в git.

## Відновлення

Скрипт **додає і оновлює** рядки за первинним ключем. Рядки, яких у файлі немає, він не видаляє. Це не заміна всьому дампу Supabase.

Спочатку на копію, не на прод:

```bash
node scripts/restore-data.js --from backups/2026-12-06-10-00 --confirm RESTORE
```

Прод (`ckjnslghayotuxyrihcu`) скрипт відхиляє, доки ви свідомо не додасте `--allow-production`. Перед цим зупиніться і переконайтесь, що це той файл.

Порядок усередині скрипта: спочатку `users`, потім профілі і локації, потім решта. Так зовнішні ключі не б’ються об порожню таблицю користувачів.

Якщо на плані є щоденний бекап Supabase і треба відкотити всю базу, користуйтесь Dashboard → Database → Backups, а не цим скриптом. Скрипт — для окремих таблиць і для плану без щоденних бекапів.

## Перед міграцією 029

1. `npm run backup:export`
2. Перевірте, що в `manifest.json` є рядки `locations` і `users`
3. Лише потім виконуйте SQL з `supabase/migrations/029_lock_down_public_api.sql`
