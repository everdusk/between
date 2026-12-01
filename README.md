# Between

**Репозиторий:** [github.com/everdusk/between](https://github.com/everdusk/between)  
**Production:** [https://between-rouge.vercel.app/](https://between-rouge.vercel.app/)

Telegram Mini App — личный дневник для подготовки к еженедельной психотерапии.  
Интерфейс на русском; бренд — **Between**.

**Бот:** [@BetweenJournalBot](https://t.me/BetweenJournalBot)

## Возможности

- **Дневник** — несколько заметок в день, самочувствие словами, темы из текста
- **Неделя** — сводка с последнего сеанса, тренды, бриф к сеансу
- **Сеансы** — ближайшая дата или еженедельное расписание, итоги встречи
- **Бот** — каждая реплика отдельной заметкой; опросы в 9:00, 14:00 и 18:00; вопрос в 21:00, если за день не было текста
- Mini App sync по Telegram `initData` (вне Telegram — `localStorage`)

## Локальный запуск

```bash
npm install
cp .env.example .env.local   # опционально, для webhook/sync
npm run dev
```

Откройте [http://127.0.0.1:43123](http://127.0.0.1:43123). В шапке будет «Гость · режим разработки».

## Telegram

Подробности: [`docs/telegram-setup.md`](./docs/telegram-setup.md).

| Шаг | Статус |
| --- | --- |
| Бот `@BetweenJournalBot` | Готово |
| Production HTTPS | `https://between-rouge.vercel.app/` |
| Menu Button → Web App | Укажите production URL в BotFather |
| `BOT_TOKEN` + Upstash Redis в Vercel | Нужно для чата → дневник |
| Webhook → `/api/telegram/webhook` | После env (см. docs) |

### Env (Vercel)

- `BOT_TOKEN`
- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`
- `BETWEEN_STORAGE_KEYRING` для каждой среды с Redis ([настройка и миграция](docs/private-storage.md))
- `TELEGRAM_WEBHOOK_SECRET` (рекомендуется)
- `NEXT_PUBLIC_APP_URL` (опционально)
- `AITUNNEL_API_KEY` (опционально, DeepSeek V4.1 Flash для брифа и тем)

## Стек

Next.js (App Router), TypeScript, Tailwind, shadcn/ui, `@twa-dev/sdk`, Upstash Redis.

## Не в этой версии

PDF, шаринг с терапевтом.

Браузерный дневник — `/journal`: код на почту (он же в теме письма), либо VK, Яндекс и Сбер. Бот в Telegram подключается из карточки аккаунта.
