# Настройка безопасной админ-панели на Vercel

Админ-панель хранит пароль и доступ к GitHub только на сервере Vercel. Не добавляйте эти значения с префиксом `VITE_`: такие переменные доступны в браузере посетителя.

## 1. Создайте хеш пароля

```bash
npm run password:generate <ваш-надёжный-пароль>
```

Сохраните выданный SHA-256-хеш. Сам пароль в репозиторий и Vercel не добавляется.

## 2. Задайте переменные в Vercel

Откройте проект **OK-STUDIO** → **Settings** → **Environment Variables** и добавьте для Production, Preview и Development:

```text
GITHUB_TOKEN=ghp_...
GITHUB_OWNER=Tor2024
GITHUB_REPO=OK-STUDIO
GITHUB_BRANCH=main
ADMIN_PASSWORD_HASH=<SHA-256-хеш из шага 1>
```

Токен GitHub должен иметь доступ **Contents: Read and write** к репозиторию `Tor2024/OK-STUDIO`.

## 3. Redeploy

После сохранения переменных запустите новый deployment. Затем откройте `/admin`, войдите паролем и добавьте проект: в поле **PROJEKTBILD** выберите PNG, JPG или WebP до 3 МБ. Файл автоматически коммитится в `public/images/projects` на GitHub, после чего путь изображения подставляется в проект.

## Безопасность

- Не используйте имя переменной `VITE_GITHUB_TOKEN` или `VITE_ADMIN_PASSWORD_HASH`.
- Используйте отдельный токен GitHub с минимально необходимыми правами.
- При подозрении на утечку отзовите старый GitHub-токен и создайте новый.
