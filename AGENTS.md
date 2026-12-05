<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Модели компаньона

Не вызывай GPT-6.2 Astra и GPT-6.2 Sol через API Between и не подключай их к боту. Это относится также к сравнению моделей, тестовым диалогам и генерации черновиков.

## Дизайн


В Telegram Mini App политика конфиденциальности доступна через сам Telegram. Внутри Mini App не дублировать её текст или ссылку, в том числе в профиле и на экране оплаты. Для веба и MAX показывать политику сервиса.

Интерфейс Mini App собирается по `docs/design-system.md`. Новые экраны берут токены и поверхности оттуда (`glass`, `glass-strong`, `ink`, док вкладок). Палитру, радиусы и цвета чувств заново не задают. В Telegram цвета темы клиента уже прокинуты в `src/lib/telegram.ts`; не хардкодить фон и кнопки поверх этого.

## Реестр карточек компаньона

При каждой моей правке карточек в коде, книжной коллекции или базе AI Tunnel обновляй в рамках той же задачи существующую Google Таблицу «Between · Карточки компаньона» в папке ChatGPT на Диске владельца, лист «Карточки». Это относится и к добавлению, переименованию и удалению через кабинет AI Tunnel.

Синхронизируй изменения сценариев, условий подбора и примеров реплик, относящихся к карточкам, включая сценарии из кода. Изменения интерфейса и сводок дневника, включая блок «Успехи», за пределами реестра.

Сопоставляй строки по ID, сохраняй пользовательские пометки, комментарии и дополнительные колонки. Проверяй реальные документы и статус индексации в базе Between перед сменой пометки RAG. Если версия в коде и в индексе различается, сохрани обе. Если карточка осталась хотя бы в одном источнике, обнови место доступности. Для полной сверки команда `node scripts/companion-card-registry.mjs <каталог проверенных Markdown из RAG> <rows.json>` объединяет снимок базы с кодом и книгами. После записи перечитай изменённые строки и проверь ID, текст и место доступности. Если Диск недоступен, укажи, какие строки не синхронизированы.
