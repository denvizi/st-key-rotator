const SETTINGS_KEY = 'key_rotator';
const PANEL_ID = 'key_rotator_settings';
const TOASTR_METHODS = ['info', 'warning', 'error', 'success'];
const TOASTR_WRAP_FLAG = '__keyRotatorToastrWrapped';

const DEFAULT_SUPPRESS_REGEX_PATTERN =
    'regex.*(обнов|update|устарел|outdated|reload|перезагруз)|(обнов|update|устарел|outdated|reload|перезагруз).*regex|регуляр.*(обнов|устарел|перезагруз)';

const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    showToast: true,
    provider: 'auto',
    keyMask: '',
    suppressRegexNotice: true,
    suppressRegexPattern: DEFAULT_SUPPRESS_REGEX_PATTERN,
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

let cachedSuppressPattern = null;
let cachedSuppressRegex = null;
let toastContainerObserver = null;
let toastBodyObserver = null;
let toastBodyObserverSubtree = false;
let observedToastContainer = null;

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
    if (typeof settings.keyMask !== 'string') {
        settings.keyMask = DEFAULT_SETTINGS.keyMask;
    }
    if (typeof settings.suppressRegexNotice !== 'boolean') {
        settings.suppressRegexNotice = DEFAULT_SETTINGS.suppressRegexNotice;
    }
    if (typeof settings.suppressRegexPattern !== 'string') {
        settings.suppressRegexPattern = DEFAULT_SETTINGS.suppressRegexPattern;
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

function wildcardToRegExp(mask) {
    try {
        const escaped = String(mask).replace(/[.+^${}()|[\]\\]/g, '\\$&');
        const pattern = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
        return new RegExp(`^${pattern}$`, 'i');
    } catch (error) {
        console.warn('[KeyRotator] Failed to compile wildcard mask:', mask, error);
        return null;
    }
}

function parseKeyMasks(maskString) {
    if (typeof maskString !== 'string' || !maskString.trim()) {
        return [];
    }

    return maskString
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => wildcardToRegExp(part))
        .filter(Boolean);
}

function filterKeysByMask(keys, maskString) {
    const maskRegexes = parseKeyMasks(maskString);
    if (maskRegexes.length === 0) {
        return { keys, maskActive: false };
    }

    const filtered = keys.filter((k) => {
        const label = typeof k?.label === 'string' ? k.label.trim() : '';
        if (!label) {
            return false;
        }
        return maskRegexes.some((rx) => rx.test(label));
    });

    return { keys: filtered, maskActive: true };
}

function compileSuppressRegex(pattern) {
    if (typeof pattern !== 'string' || !pattern.trim()) {
        return null;
    }

    if (pattern === cachedSuppressPattern) {
        return cachedSuppressRegex;
    }

    try {
        const compiled = new RegExp(pattern, 'i');
        cachedSuppressPattern = pattern;
        cachedSuppressRegex = compiled;
        return compiled;
    } catch (error) {
        console.warn('[KeyRotator] Invalid suppressRegexPattern:', error);
        cachedSuppressPattern = pattern;
        cachedSuppressRegex = null;
        return null;
    }
}

function shouldSuppressNotice(text) {
    try {
        if (!text) {
            return false;
        }

        const settings = getSettings();
        if (!settings.suppressRegexNotice) {
            return false;
        }

        const regex = compileSuppressRegex(settings.suppressRegexPattern);
        if (!regex) {
            return false;
        }

        return regex.test(String(text));
    } catch (error) {
        console.warn('[KeyRotator] Error matching suppressRegexPattern:', error);
        return false;
    }
}

function extractToastText(value) {
    if (value == null) {
        return '';
    }
    if (typeof value === 'string') {
        return value;
    }
    if (typeof value === 'object') {
        if (typeof value.textContent === 'string') {
            return value.textContent;
        }
        if (typeof value.text === 'function') {
            try {
                return String(value.text() ?? '');
            } catch {
                // ignore jQuery/custom object errors
            }
        }
    }
    return String(value);
}

function installToastrHook() {
    try {
        if (typeof window === 'undefined' || !window.toastr || typeof window.toastr !== 'object') {
            return false;
        }

        const toastrObj = window.toastr;
        for (const method of TOASTR_METHODS) {
            const original = toastrObj[method];
            if (typeof original !== 'function' || original[TOASTR_WRAP_FLAG]) {
                continue;
            }

            const wrapped = function (...args) {
                try {
                    const messageText = extractToastText(args[0]);
                    const titleText = extractToastText(args[1]);
                    const combined = `${titleText} ${messageText}`.trim();

                    if (
                        shouldSuppressNotice(titleText) ||
                        shouldSuppressNotice(messageText) ||
                        shouldSuppressNotice(combined)
                    ) {
                        console.debug(`[KeyRotator] Suppressed toastr.${method}:`, combined);
                        return undefined;
                    }
                } catch (error) {
                    console.warn('[KeyRotator] Error in toastr wrapper:', error);
                }

                return original.apply(this, args);
            };

            wrapped[TOASTR_WRAP_FLAG] = true;
            toastrObj[method] = wrapped;
        }

        return true;
    } catch (error) {
        console.warn('[KeyRotator] Failed to install toastr hook:', error);
        return false;
    }
}

function checkAndRemoveToastNode(node) {
    try {
        if (!node || node.nodeType !== 1) {
            return;
        }

        const toasts = [];
        if (node.classList?.contains('toast')) {
            toasts.push(node);
        } else if (typeof node.querySelectorAll === 'function') {
            node.querySelectorAll('.toast').forEach((el) => toasts.push(el));
        }

        for (const toastEl of toasts) {
            const text = String(toastEl.textContent ?? '').trim();
            if (shouldSuppressNotice(text)) {
                toastEl.remove();
                console.debug('[KeyRotator] Removed matching .toast node:', text);
            }
        }
    } catch (error) {
        console.warn('[KeyRotator] Error checking toast DOM node:', error);
    }
}

function handleToastMutations(mutations) {
    try {
        for (const mutation of mutations) {
            if (mutation.type === 'childList') {
                for (const added of mutation.addedNodes || []) {
                    checkAndRemoveToastNode(added);
                }
            } else if (mutation.type === 'characterData') {
                const toastEl = mutation.target?.parentElement?.closest?.('.toast');
                if (toastEl) {
                    checkAndRemoveToastNode(toastEl);
                }
            }
        }
    } catch (error) {
        console.warn('[KeyRotator] Error in toast MutationObserver:', error);
    }
}

function attachToastContainerObserver(container) {
    try {
        if (!container || typeof MutationObserver === 'undefined') {
            return;
        }

        if (observedToastContainer === container && toastContainerObserver) {
            return;
        }

        if (toastContainerObserver) {
            toastContainerObserver.disconnect();
        }

        observedToastContainer = container;
        toastContainerObserver = new MutationObserver(handleToastMutations);
        toastContainerObserver.observe(container, {
            childList: true,
            subtree: true,
            characterData: true,
        });

        checkAndRemoveToastNode(container);

        // Once #toast-container is observed directly, narrow the body watcher to shallow childList
        if (toastBodyObserver && toastBodyObserverSubtree && document.body) {
            toastBodyObserver.disconnect();
            toastBodyObserverSubtree = false;
            toastBodyObserver.observe(document.body, {
                childList: true,
                subtree: false,
            });
        }
    } catch (error) {
        console.warn('[KeyRotator] Failed to attach observer to #toast-container:', error);
    }
}

function installToastMutationObserver() {
    try {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
            return false;
        }

        const existingContainer = document.getElementById('toast-container');
        if (existingContainer) {
            attachToastContainerObserver(existingContainer);
        }

        if (!toastBodyObserver && document.body) {
            toastBodyObserver = new MutationObserver((mutations) => {
                try {
                    for (const mutation of mutations) {
                        for (const added of mutation.addedNodes || []) {
                            if (!added || added.nodeType !== 1) {
                                continue;
                            }

                            if (added.id === 'toast-container') {
                                attachToastContainerObserver(added);
                            } else {
                                const nestedContainer =
                                    typeof added.querySelector === 'function'
                                        ? added.querySelector('#toast-container')
                                        : null;
                                if (nestedContainer) {
                                    attachToastContainerObserver(nestedContainer);
                                } else {
                                    checkAndRemoveToastNode(added);
                                }
                            }
                        }
                    }

                    if (observedToastContainer && !document.contains(observedToastContainer)) {
                        toastContainerObserver?.disconnect();
                        toastContainerObserver = null;
                        observedToastContainer = null;
                    }
                } catch (error) {
                    console.warn('[KeyRotator] Error in body toast observer:', error);
                }
            });

            toastBodyObserverSubtree = !existingContainer;
            toastBodyObserver.observe(document.body, {
                childList: true,
                subtree: toastBodyObserverSubtree,
            });
        }

        return true;
    } catch (error) {
        console.warn('[KeyRotator] Failed to install toast MutationObserver:', error);
        return false;
    }
}

function installToastSuppression() {
    installToastrHook();
    installToastMutationObserver();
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
    const keyMaskInput = document.getElementById('key_rotator_key_mask');
    const suppressRegexCheckbox = document.getElementById('key_rotator_suppress_regex_notice');
    const suppressRegexPatternInput = document.getElementById('key_rotator_suppress_regex_pattern');

    if (enabledInput) {
        enabledInput.checked = Boolean(settings.enabled);
    }
    if (showToastInput) {
        showToastInput.checked = Boolean(settings.showToast);
    }
    if (providerSelect) {
        providerSelect.value = settings.provider || DEFAULT_SETTINGS.provider;
    }
    if (keyMaskInput) {
        keyMaskInput.value = settings.keyMask ?? DEFAULT_SETTINGS.keyMask;
    }
    if (suppressRegexCheckbox) {
        suppressRegexCheckbox.checked = Boolean(settings.suppressRegexNotice);
    }
    if (suppressRegexPatternInput) {
        suppressRegexPatternInput.value = settings.suppressRegexPattern ?? DEFAULT_SETTINGS.suppressRegexPattern;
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
                    <div class="flex-container flexFlowColumn" style="margin-top: 6px;">
                        <label for="key_rotator_key_mask">Маска имени ключей (wildcard, через запятую)</label>
                        <input id="key_rotator_key_mask" class="text_pole" type="text" placeholder="link* (например: link*, prod*)" />
                    </div>
                    <hr class="sysHR" />
                    <label class="checkbox_label" for="key_rotator_suppress_regex_notice">
                        <input id="key_rotator_suppress_regex_notice" type="checkbox" />
                        <span>Скрывать уведомления об обновлении Regex</span>
                    </label>
                    <div class="flex-container flexFlowColumn" style="margin-top: 6px;">
                        <label for="key_rotator_suppress_regex_pattern">Паттерн фильтра уведомлений (RegExp)</label>
                        <input id="key_rotator_suppress_regex_pattern" class="text_pole" type="text" placeholder="regex.*(обнов|update|...)" />
                    </div>
                </div>
            </div>
        `;

        container.appendChild(wrapper);
        syncUIValues(settings);

        const enabledInput = document.getElementById('key_rotator_enabled');
        const showToastInput = document.getElementById('key_rotator_show_toast');
        const providerSelect = document.getElementById('key_rotator_provider');
        const keyMaskInput = document.getElementById('key_rotator_key_mask');
        const suppressRegexCheckbox = document.getElementById('key_rotator_suppress_regex_notice');
        const suppressRegexPatternInput = document.getElementById('key_rotator_suppress_regex_pattern');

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

        keyMaskInput?.addEventListener('input', (event) => {
            const currentCtx = getSTContext();
            const currentSettings = getSettings(currentCtx);
            currentSettings.keyMask = String(event.target.value ?? '');
            saveSettings(currentCtx);
        });

        suppressRegexCheckbox?.addEventListener('change', (event) => {
            const currentCtx = getSTContext();
            const currentSettings = getSettings(currentCtx);
            currentSettings.suppressRegexNotice = Boolean(event.target.checked);
            saveSettings(currentCtx);
        });

        suppressRegexPatternInput?.addEventListener('input', (event) => {
            const currentCtx = getSTContext();
            const currentSettings = getSettings(currentCtx);
            currentSettings.suppressRegexPattern = String(event.target.value ?? '');
            saveSettings(currentCtx);
        });

        return true;
    } catch (error) {
        console.error('[KeyRotator] Failed to mount settings UI:', error);
        return false;
    }
}

function initExtension() {
    getSettings();
    installToastSuppression();
    mountSettingsUI();

    try {
        const ctx = getSTContext();
        const appReadyEvent = ctx?.event_types?.APP_READY ?? 'app_ready';
        if (ctx?.eventSource && typeof ctx.eventSource.on === 'function') {
            ctx.eventSource.on(appReadyEvent, () => {
                installToastSuppression();
                mountSettingsUI();
            });
        }
    } catch (error) {
        console.warn('[KeyRotator] Could not register APP_READY listener:', error);
    }
}

globalThis.keyRotatorInterceptor = async function (_chat, _contextSize, _abort, type) {
    try {
        installToastSuppression();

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

        const rawKeys = state?.[targetKey];
        if (!Array.isArray(rawKeys)) {
            return;
        }

        const { keys, maskActive } = filterKeysByMask(rawKeys, settings.keyMask);
        if (keys.length < 2) {
            if (maskActive) {
                console.debug(
                    `[KeyRotator] Skip ${targetKey}: mask "${settings.keyMask}" matched ${keys.length} key(s) (< 2)`,
                );
            }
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

installToastrHook();

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initExtension, { once: true });
    } else {
        initExtension();
    }
}
