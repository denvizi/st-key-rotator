# Key Rotator (SillyTavern / TauriTavern)

Стороннее расширение для SillyTavern и TauriTavern, автоматически переключающее сохранённые API-ключи по кругу (round-robin) перед каждой генерацией и свайпом (кроме `quiet`-генераций).

## Возможности

- Автоматическая ротация сохранённых ключей через `generate_interceptor` (`keyRotatorInterceptor`).
- Автоопределение провайдера (`auto`) по текущему `chat_completion_source` (`custom`, `openai`, `claude`, `openrouter`, `makersuite`, `deepseek`, `xai`, `mistralai`, `groq`) с фоллбеком на `api_key_custom`, либо ручной выбор провайдера.
- Фильтрация ключей по wildcard-маске имени (`keyMask`, например `link*` или `link*, prod*`) с поддержкой `*` и `?` без учёта регистра.
- Двухслойное подавление уведомлений об обновлении Regex (перехват `window.toastr` + `MutationObserver` на `#toast-container` / `document.body`) с настраиваемым RegExp-паттерном.
- Работа через `/scripts/secrets.js` с автоматическим фоллбеком на `/api/secrets/read` и `/api/secrets/rotate`.
- Настройки в панели **Extensions** (`#extensions_settings2`):
  - **Включить ротацию ключей** (`enabled`)
  - **Показывать уведомление при смене** (`showToast`)
  - **Провайдер** (`provider`)
  - **Маска имени ключей** (`keyMask`)
  - **Скрывать уведомления об обновлении Regex** (`suppressRegexNotice`)
  - **Паттерн фильтра уведомлений** (`suppressRegexPattern`)
- Безопасная обработка ошибок: любые сбои логируются в консоль и не прерывают генерацию.
- В коде расширения не хранятся API-ключи — используются только ключи, сохранённые в хранилище секретов SillyTavern / TauriTavern.

## Установка

1. Откройте **Extensions -> Install extension** в SillyTavern или TauriTavern.
2. Вставьте ссылку на этот репозиторий: `https://github.com/denvizi/st-key-rotator`.
3. Добавьте 2 или более API-ключей для нужного провайдера в стандартных настройках API.
4. При необходимости настройте расширение в блоке **Key Rotator** на вкладке **Extensions**.
