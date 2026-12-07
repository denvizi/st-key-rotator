const SETTINGS_KEY = 'key_rotator';
const PANEL_ID = 'key_rotator_settings';

const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    showToast: true,
    provider: 'auto',
});

const SOURCE_TO_SECRET_KEY = Object.freeze({
    custom: 'api_key_custom',
    openai: 'api_key_openai',
    claude: 'api_key_claude',
    openrouter: 'api_key_openrouter',
    makersuite: 'api_key_makersuite',
    deepseek: 'api_key_deepseek',
    xai: 'api_key_xai',
    mistralai: 'api_key_mistralai',
    groq: 'api_key_groq',
});

const PROVIDER_OPTIONS = [
    { value: 'auto', label: 'auto (по текущему источнику)' },
    { value: 'api_key_custom', label: 'api_key_custom' },
    { value: 'api_key_openai', label: 'api_key_openai' },
    { value: 'api_key_claude', label: 'api_key_claude' },
    { value: 'api_key_openrouter', label: 'api_key_openrouter' },
    { value: 'api_key_makersuite', label: 'api_key_makersuite' },
    { value: 'api_key_deepseek', label: 'api_key_deepseek' },
];

function getSTContext() {
    try {
        if (typeof SillyTavern !== 'undefined' && typeof SillyTavern.getContext === 'function') {
            return SillyTavern.getContext();
        }
    } catch (error) {
        console.warn('[KeyRotator] Failed to read SillyTavern context:', error);
    }
    return null;
}

function getSettings(ctx = getSTContext()) {
    if (!ctx || !ctx.extensionSettings) {
        return { ...DEFAULT_SETTINGS };
    }

    if (!ctx.extensionSettings[SETTINGS_KEY] || typeof ctx.extensionSettings[SETTINGS_KEY] !== 'object') {
        ctx.extensionSettings[SETTINGS_KEY] = { ...DEFAULT_SETTINGS };
    }

    const settings = ctx.extensionSettings[SETTINGS_KEY];
    if (typeof settings.enabled !== 'boolean') {
        settings.enabled = DEFAULT_SETTINGS.enabled;
    }
    if (typeof settings.showToast !== 'boolean') {
        settings.showToast = DEFAULT_SETTINGS.showToast;
    }
    if (typeof settings.provider !== 'string' || !settings.provider) {
        settings.provider = DEFAULT_SETTINGS.provider;
    }

    return settings;
}

function saveSettings(ctx = getSTContext()) {
    try {
        if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
            ctx.saveSettingsDebounced();
        }
    } catch (error) {
        console.warn('[KeyRotator] Failed to save settings:', error);
    }
}

function resolveTargetKey(settings, ctx) {
    if (settings.provider && settings.provider !== 'auto') {
        return settings.provider;
    }

    const source = ctx?.chatCompletionSettings?.chat_completion_source;
    if (typeof source === 'string' && Object.prototype.hasOwnProperty.call(SOURCE_TO_SECRET_KEY, source)) {
        return SOURCE_TO_SECRET_KEY[source];
    }

    return 'api_key_custom';
}

function buildRequestHeaders(ctx) {
    if (ctx && typeof ctx.getRequestHeaders === 'function') {
        const headers = ctx.getRequestHeaders();
        if (headers && typeof headers === 'object') {
            return { 'Content-Type': 'application/json', ...headers };
        }
    }
    return { 'Content-Type': 'application/json' };
}

async function fetchSecretStateFallback(ctx) {
    const response = await fetch('/api/secrets/read', {
        method: 'POST',
        headers: buildRequestHeaders(ctx),
    });

    if (!response.ok) {
        throw new Error(`Failed to read secrets via fallback: HTTP ${response.status}`);
    }

    return response.json();
}

async function rotateSecretFallback(ctx, targetKey, secretId) {
    const response = await fetch('/api/secrets/rotate', {
        method: 'POST',
        headers: buildRequestHeaders(ctx),
        body: JSON.stringify({ key: targetKey, id: secretId }),
    });

    if (!response.ok) {
        throw new Error(`Failed to rotate secret via fallback: HTTP ${response.status}`);
    }
}

async function loadSecretsModule() {
    try {
        return await import('/scripts/secrets.js');
    } catch (error) {
        console.warn('[KeyRotator] /scripts/secrets.js unavailable, falling back to /api/secrets/*:', error);
        return null;
    }
}

function getKeyDisplayName(secret) {
    if (!secret || typeof secret !== 'object') {
        return 'unknown';
    }
    if (typeof secret.label === 'string' && secret.label.trim()) {
        return secret.label.trim();
    }
    if (typeof secret.value === 'string' && secret.value.trim()) {
        return secret.value.trim();
    }
    return String(secret.id ?? 'unknown');
}

function syncUIValues(settings) {
    const enabledInput = document.getElementById('key_rotator_enabled');
    const showToastInput = document.getElementById('key_rotator_show_toast');
    const providerSelect = document.getElementById('key_rotator_provider');

    if (enabledInput) {
        enabledInput.checked = Boolean(settings.enabled);
    }
    if (showToastInput) {
        showToastInput.checked = Boolean(settings.showToast);
    }
    if (providerSelect) {
        providerSelect.value = settings.provider || DEFAULT_SETTINGS.provider;
    }
}

function mountSettingsUI() {
    try {
        const container = document.getElementById('extensions_settings2');
        if (!container) {
            return false;
        }

        const ctx = getSTContext();
        const settings = getSettings(ctx);

        if (document.getElementById(PANEL_ID)) {
            syncUIValues(settings);
            return true;
        }

        const optionsHtml = PROVIDER_OPTIONS
            .map(({ value, label }) => `<option value="${value}">${label}</option>`)
            .join('');

        const wrapper = document.createElement('div');
        wrapper.id = PANEL_ID;
        wrapper.className = 'key-rotator-settings';
        wrapper.innerHTML = `
            <div class="inline-drawer">
                <div class="inline-drawer-toggle inline-drawer-header">
                    <b>Key Rotator</b>
                    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                </div>
                <div class="inline-drawer-content">
                    <label class="checkbox_label" for="key_rotator_enabled">
                        <input id="key_rotator_enabled" type="checkbox" />
                        <span>Включить ротацию ключей</span>
                    </label>
                    <label class="checkbox_label" for="key_rotator_show_toast">
                        <input id="key_rotator_show_toast" type="checkbox" />
                        <span>Показывать уведомление при смене</span>
                    </label>
                    <div class="flex-container flexFlowColumn" style="margin-top: 6px;">
                        <label for="key_rotator_provider">Провайдер (provider)</label>
                        <select id="key_rotator_provider" class="text_pole">
                            ${optionsHtml}
                        </select>
                    </div>
                </div>
            </div>
        `;

        container.appendChild(wrapper);
        syncUIValues(settings);

        const enabledInput = document.getElementById('key_rotator_enabled');
        const showToastInput = document.getElementById('key_rotator_show_toast');
        const providerSelect = document.getElementById('key_rotator_provider');

        enabledInput?.addEventListener('change', (event) => {
            const currentCtx = getSTContext();
            const currentSettings = getSettings(currentCtx);
            currentSettings.enabled = Boolean(event.target.checked);
            saveSettings(currentCtx);
        });

        showToastInput?.addEventListener('change', (event) => {
            const currentCtx = getSTContext();
            const currentSettings = getSettings(currentCtx);
            currentSettings.showToast = Boolean(event.target.checked);
            saveSettings(currentCtx);
        });

        providerSelect?.addEventListener('change', (event) => {
            const currentCtx = getSTContext();
            const currentSettings = getSettings(currentCtx);
            currentSettings.provider = String(event.target.value || DEFAULT_SETTINGS.provider);
            saveSettings(currentCtx);
        });

        return true;
    } catch (error) {
        console.error('[KeyRotator] Failed to mount settings UI:', error);
        return false;
    }
}

function initExtension() {
    mountSettingsUI();

    try {
        const ctx = getSTContext();
        const appReadyEvent = ctx?.event_types?.APP_READY ?? 'app_ready';
        if (ctx?.eventSource && typeof ctx.eventSource.on === 'function') {
            ctx.eventSource.on(appReadyEvent, () => {
                mountSettingsUI();
            });
        }
    } catch (error) {
        console.warn('[KeyRotator] Could not register APP_READY listener:', error);
    }
}

globalThis.keyRotatorInterceptor = async function (_chat, _contextSize, _abort, type) {
    try {
        const ctx = getSTContext();
        const settings = getSettings(ctx);

        if (!settings.enabled || type === 'quiet') {
            return;
        }

        const targetKey = resolveTargetKey(settings, ctx);
        const secretsModule = await loadSecretsModule();

        let state = null;
        let useModuleRotate = false;

        if (secretsModule && typeof secretsModule.readSecretState === 'function') {
            await secretsModule.readSecretState();
            state = secretsModule.secret_state;
            useModuleRotate = typeof secretsModule.rotateSecret === 'function';
        }

        if (!state || typeof state !== 'object') {
            state = await fetchSecretStateFallback(ctx);
        }

        const keys = state?.[targetKey];
        if (!Array.isArray(keys) || keys.length < 2) {
            return;
        }

        const idx = keys.findIndex((k) => Boolean(k?.active));
        const nextIdx = idx >= 0 ? (idx + 1) % keys.length : 0;
        const next = keys[nextIdx];

        if (!next || !next.id) {
            return;
        }

        if (useModuleRotate) {
            await secretsModule.rotateSecret(targetKey, next.id);
        } else {
            await rotateSecretFallback(ctx, targetKey, next.id);
        }

        const displayName = getKeyDisplayName(next);
        console.log(`[KeyRotator] Switched ${targetKey} to ${displayName} (${nextIdx + 1}/${keys.length})`);

        if (settings.showToast && typeof window !== 'undefined' && window.toastr && typeof window.toastr.info === 'function') {
            window.toastr.info(
                `${displayName} (${nextIdx + 1}/${keys.length})`,
                `Key Rotator: ${targetKey}`,
                { timeOut: 1500 },
            );
        }
    } catch (error) {
        console.error('[KeyRotator] Error during key rotation:', error);
    }
};

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initExtension, { once: true });
    } else {
        initExtension();
    }
}
