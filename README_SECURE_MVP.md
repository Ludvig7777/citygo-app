# CITYGO — безопасный MVP (отдельная ветка)
Эта ветка не меняет main и не публикует сайт сама по себе.

## Что добавлено
- Worker проверяет подпись Telegram Mini App initData и срок auth_date.
- Все операции с Supabase выполняются сервером; service-role key не попадает в браузер.
- Лента заказов и принятие доступны только активным курьерам из courier_allowlist.
- Админские маршруты дополнительно проверяют OWNER_TELEGRAM_ID.
- SQL закрывает прямой доступ anon/authenticated к таблицам orders и courier_allowlist.

## ВАЖНО перед применением
1. Сделайте резервную копию Supabase.
2. Убедитесь, что таблица public.orders существует и имеет колонки, используемые текущим приложением: id, customer_id, customer_name, courier_id, courier_name, point_a, point_b, description, price, contact, status, created_at.
3. Проверьте имена старых RLS policies вручную. SQL удаляет известные политики прототипа; неизвестные permissive policies нужно удалить отдельно.
4. Выполните supabase_migration.sql в Supabase SQL Editor только после проверки. После миграции старый фронтенд, напрямую работающий с Supabase, перестанет работать — сначала надо развернуть согласованную новую версию UI и Worker.
5. Создайте отдельный Cloudflare Worker и задайте secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TELEGRAM_BOT_TOKEN, OWNER_TELEGRAM_ID. Не присылайте эти значения в чат.
6. Задайте ALLOWED_ORIGINS как список точных origin через запятую (например, только те origin, которые реально увидите в запросах Mini App). Не используйте *; разрешайте только проверенные origin. Старое имя ALLOWED_ORIGIN также поддерживается.
7. Добавьте Telegram ID владельца как OWNER_TELEGRAM_ID. Добавление/блокировка курьеров делается только через защищённые admin API.
8. Сначала протестируйте в staging-копии базы и отдельном Worker. Не запускайте публично до проверки сценариев.

## Маршруты
GET /api/me
POST /api/orders
GET /api/orders/feed (только allowlist)
GET /api/orders/mine
POST /api/orders/:uuid/claim
POST /api/orders/:uuid/status  body: {"status":"picked_up"|"delivered"}
GET /api/admin/couriers
POST /api/admin/couriers body: {"telegram_id":"...","display_name":"..."}
POST /api/admin/couriers/:telegram_id body: {"active":true|false}

Все запросы должны передавать заголовок X-Telegram-Init-Data с Telegram WebApp initData.


## Настройка адреса API во фронтенде
В `index.html` замени `https://YOUR-CITYGO-API.workers.dev` в константе `API_BASE` на точный адрес опубликованного Worker. Не публикуй страницу, пока адрес не заменён и API не прошёл тесты.
