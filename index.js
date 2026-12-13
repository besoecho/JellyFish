const SOURCES = [
    { id: 'wand', label: '魔法棒', roots: ['#extensionsMenu'], selector: '.list-group-item[id]' },
    { id: 'options', label: '左下菜单', roots: ['#options'], selector: 'a[id], button[id], .menu_button[id]' },
];
const q = (selector, root = document) => root.querySelector(selector);
const ctx = () => SillyTavern.getContext();
const sourceDef = id => SOURCES.find(source => source.id === id);
const sourceLabel = id => sourceDef(id || 'wand')?.label || '魔法棒';
const shortcutKey = item => `${item.source || 'wand'}:${item.id}`;

function db() {
    const value = ctx().extensionSettings.jellyfish ??= { shortcuts: [] };
    if (!Array.isArray(value.shortcuts)) value.shortcuts = [];
    value.shortcuts = value.shortcuts.filter(item => item && typeof item.id === 'string' && item.id && item.source !== 'extensions');
    if (value.barPosition !== 'composer') value.barPosition = 'top';
    return value;
}

function save() {
    ctx().saveSettingsDebounced();
}

function node(tag, text = '', className = '') {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    if (tag === 'button') element.type = 'button';
    return element;
}

function notify(message, error = false) {
    if (globalThis.toastr) toastr[error ? 'error' : 'info'](message, 'JellyFish', { escapeHtml: true });
    else console[error ? 'error' : 'info']('JellyFish', message);
}

function isSuppressed(element, root) {
    for (let current = element; current && current !== root; current = current.parentElement) {
        if (current.hidden || current.classList.contains('displayNone') || current.style.display === 'none') return true;
    }
    return false;
}

function originalAction(saved) {
    const source = sourceDef(saved.source || 'wand');
    if (!source) return null;
    for (const selector of source.roots) {
        const root = q(selector);
        if (!root) continue;
        const element = [...root.querySelectorAll(source.selector)].find(item => item.id === saved.id && !isSuppressed(item, root));
        if (element) return element;
    }
    return null;
}

function actionInfo(element, source) {
    const icon = element.querySelector('.extensionsMenuExtensionButton, .fa-solid, .fa-regular, .fa-brands');
    const iconClass = icon
        ? [...icon.classList].filter(name => !['extensionsMenuExtensionButton', 'fa-fw'].includes(name)).join(' ')
        : 'fa-solid fa-puzzle-piece';
    const label = (element.textContent || '').replace(/\s+/g, ' ').trim() || element.title || element.id;
    return {
        id: element.id,
        source: source || SOURCES.find(item => item.roots.some(selector => element.closest(selector)))?.id || 'wand',
        label,
        icon: iconClass || 'fa-solid fa-puzzle-piece',
    };
}

function availableActions() {
    const seen = new Set();
    const items = [];
    for (const source of SOURCES) {
        for (const selector of source.roots) {
            const root = q(selector);
            if (!root) continue;
            for (const element of root.querySelectorAll(source.selector)) {
                if (isSuppressed(element, root)) continue;
                const info = actionInfo(element, source.id);
                if (seen.has(shortcutKey(info))) continue;
                seen.add(shortcutKey(info));
                items.push(info);
            }
        }
    }
    return items;
}

function appendIcon(button, iconClass) {
    const icon = node('i');
    icon.className = iconClass;
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
}

let bar;
let shortcutHost;
let panel;
let panelRefresh;
let scheduled = false;

function renderShortcuts() {
    if (!shortcutHost) return;
    shortcutHost.replaceChildren();
    for (const saved of db().shortcuts) {
        const original = originalAction(saved);
        const info = original ? actionInfo(original) : saved;
        const button = node('button', '', 'jf-shortcut');
        button.dataset.shortcutId = saved.id;
        button.title = original ? info.label : `未检测到：${info.label || saved.id}`;
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-disabled', String(!original));
        button.disabled = !original;
        appendIcon(button, info.icon || 'fa-solid fa-puzzle-piece');
        button.append(node('span', info.label || saved.id, 'jf-label'));
        button.addEventListener('click', () => {
            const target = originalAction(saved);
            if (!target) {
                notify(`${sourceLabel(saved.source)}里还没有“${info.label || saved.id}”，请确认原扩展已加载`, true);
                return;
            }
            target.click();
        });
        shortcutHost.append(button);
    }
}

// Several short floors can share the same scroll position at the end of a chat.
let landing;
function currentFloor(chat) {
    if (landing && chat.contains(landing.message) && Math.abs(chat.scrollTop - landing.top) < 1) {
        return landing.message;
    }
    const bounds = chat.getBoundingClientRect();
    const line = bounds.top + Math.min(70, bounds.height * 0.18);
    return [...chat.querySelectorAll('.mes[mesid]')].find(element => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > line && rect.top < bounds.bottom;
    });
}

function jump(bottom) {
    const chat = q('#chat');
    const current = chat && currentFloor(chat);
    if (!current) return;
    const bounds = chat.getBoundingClientRect();
    const rect = current.getBoundingClientRect();
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    chat.scrollBy({
        top: bottom ? rect.bottom - bounds.bottom : rect.top - bounds.top,
        behavior: reduced ? 'auto' : 'smooth',
    });
}

function lastFloor(chat) {
    if (Array.isArray(ctx().chat)) return ctx().chat.length - 1;
    const messages = chat.querySelectorAll('.mes[mesid]');
    return messages.length ? Number(messages[messages.length - 1].getAttribute('mesid')) : -1;
}

let navigation = Promise.resolve();
function navigate(value, relative = false) {
    const chat = q('#chat');
    const chatId = ctx().getCurrentChatId?.();
    const sameChat = () => chat?.isConnected && chatId === ctx().getCurrentChatId?.();
    navigation = navigation.then(async () => {
        if (!sameChat()) return;
        const current = relative && currentFloor(chat);
        if (relative && !current) return;
        const id = relative ? Number(current.getAttribute('mesid')) + value : value;
        if (!Number.isSafeInteger(id) || id < 0 || id > lastFloor(chat)) return;
        const selector = `.mes[mesid="${id}"]`;
        let message = q(selector, chat);
        if (!message) {
            // SillyTavern initially renders only the most recent part of a long chat.
            const { showMoreMessages } = await import('/script.js');
            if (!sameChat()) return;
            const first = q('.mes[mesid]', chat);
            const count = (first ? Number(first.getAttribute('mesid')) : lastFloor(chat) + 1) - id;
            if (count > 0) await showMoreMessages(count);
            if (!sameChat()) return;
            message = q(selector, chat);
            if (!message) throw new Error();
        }
        chat.scrollBy({ top: message.getBoundingClientRect().top - chat.getBoundingClientRect().top, behavior: 'instant' });
        landing?.message.classList.remove('jf-floor-target');
        landing = { message, top: chat.scrollTop };
        message.classList.add('jf-floor-target');
    }).catch(() => notify('未能加载目标楼层，请重试。', true));
}

function openFloorPicker() {
    const chat = q('#chat');
    const max = chat ? lastFloor(chat) : -1;
    if (max < 0) return notify('当前聊天还没有楼层。');
    const dialog = node('dialog', '', 'jf-panel jf-floor-picker');
    const heading = node('h2', '跳转到楼层');
    heading.id = 'jf-floor-title';
    dialog.setAttribute('aria-labelledby', heading.id);
    const emblem = node('span', '', 'jf-medusa');
    emblem.setAttribute('aria-hidden', 'true');
    heading.prepend(emblem);
    const form = node('form');
    const label = node('label', '楼层号');
    const range = node('small', `0 – ${max}`, 'jf-floor-range');
    label.append(range);
    const input = node('input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.pattern = '[0-9]+';
    input.enterKeyHint = 'go';
    input.required = true;
    input.autofocus = true;
    label.append(input);
    const cancel = node('button', '取消');
    cancel.addEventListener('click', () => dialog.close());
    const submit = node('button', '跳转');
    submit.type = 'submit';
    form.append(heading, label, cancel, submit);
    input.addEventListener('input', () => input.setCustomValidity(''));
    form.addEventListener('submit', event => {
        event.preventDefault();
        const id = Number(input.value);
        if (!Number.isSafeInteger(id) || id > lastFloor(chat)) {
            input.setCustomValidity(`请输入 0 到 ${lastFloor(chat)} 之间的楼层号`);
            input.reportValidity();
            return;
        }
        dialog.close();
        navigate(id);
    });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
}

function reorder(index, offset) {
    const shortcuts = db().shortcuts;
    const next = index + offset;
    if (next < 0 || next >= shortcuts.length) return;
    [shortcuts[index], shortcuts[next]] = [shortcuts[next], shortcuts[index]];
    save();
    renderShortcuts();
    panelRefresh?.();
}

function removeShortcut(index) {
    db().shortcuts.splice(index, 1);
    save();
    renderShortcuts();
    panelRefresh?.();
}

function addShortcut(info) {
    if (db().shortcuts.some(item => shortcutKey(item) === shortcutKey(info))) return;
    db().shortcuts.push(info);
    save();
    renderShortcuts();
    panelRefresh?.();
}

function listRow(info, showSource, missing = false) {
    const row = node('div', '', 'jf-row');
    const name = node('div', '', 'jf-row-name');
    appendIcon(name, info.icon || 'fa-solid fa-puzzle-piece');
    name.append(node('span', info.label || info.id));
    if (showSource) name.append(node('small', sourceLabel(info.source)));
    if (missing) name.append(node('small', '未检测到原入口', 'jf-missing'));
    row.append(name);
    return row;
}

function placeBar() {
    const chat = q('#chat');
    if (!chat) return;
    if (db().barPosition === 'composer') {
        const composer = q(':scope > :is(#form_sheld, #send_form)', chat.parentElement);
        if (composer) composer.before(bar);
        else chat.after(bar);
    } else {
        chat.before(bar);
    }
}

function positionSetting() {
    const group = node('fieldset', '', 'jf-position');
    group.append(node('legend', '横栏位置'));
    for (const [value, text] of [['top', '页面顶部'], ['composer', '输入框上方']]) {
        const label = node('label');
        const input = node('input');
        input.type = 'radio';
        input.name = 'jf-bar-position';
        input.value = value;
        input.checked = db().barPosition === value;
        input.addEventListener('change', () => {
            db().barPosition = value;
            placeBar();
            save();
        });
        label.append(input, text);
        group.append(label);
    }
    return group;
}

function keyboardSetting() {
    const group = node('fieldset', '', 'jf-position');
    group.append(node('legend', '输入框'));
    const label = node('label');
    const input = node('input');
    input.type = 'checkbox';
    input.checked = db().blurOnSend !== false;
    input.addEventListener('change', () => {
        db().blurOnSend = input.checked;
        save();
    });
    label.append(input, '点发送后收起键盘');
    group.append(label);
    return group;
}

function blurAfterSend(event) {
    if (!event.target.closest?.('#send_but') || ctx().extensionSettings.jellyfish?.blurOnSend === false) return;
    // The host restores composer focus in its send-button click handler.
    setTimeout(() => {
        const active = document.activeElement;
        if (active?.id === 'send_textarea') active.blur();
    }, 0);
}

function openSettings() {
    if (panel?.open) {
        panel.focus();
        return;
    }
    panel = node('dialog', '', 'jf-panel jf-settings-panel');
    panel.setAttribute('aria-labelledby', 'jf-panel-title');
    const header = node('header');
    const title = node('strong', '小水母设置');
    const emblem = node('span', '', 'jf-settings-emblem');
    emblem.setAttribute('aria-hidden', 'true');
    emblem.append(node('span', '', 'jf-medusa'));
    title.prepend(emblem);
    title.id = 'jf-panel-title';
    const close = node('button', '×');
    close.setAttribute('aria-label', '关闭');
    close.title = '关闭';
    close.addEventListener('click', () => panel.close());
    header.append(title, close);

    const body = node('section');
    const selectedTitle = node('h3', '横栏快捷键');
    const selected = node('div', '', 'jf-list');
    const availableTitle = node('h3', '可添加的功能');
    const available = node('div', '', 'jf-list');
    const refresh = node('button', '刷新列表', 'jf-refresh');
    availableTitle.append(refresh);
    body.append(positionSetting(), keyboardSetting(), selectedTitle, selected, availableTitle, available);
    panel.append(header, body);

    function renderPanel() {
        const shortcuts = db().shortcuts;
        const availableItems = availableActions();
        selected.replaceChildren();
        available.replaceChildren();

        if (!shortcuts.length) selected.append(node('p', '从下方添加功能，就会出现在横栏。', 'jf-empty'));
        shortcuts.forEach((saved, index) => {
            const original = originalAction(saved);
            const info = original ? actionInfo(original) : saved;
            const row = listRow(info, true, !original);
            const controls = node('div', '', 'jf-row-actions');
            const up = node('button', '↑');
            up.title = '前移';
            up.setAttribute('aria-label', `前移 ${info.label || saved.id}`);
            up.disabled = index === 0;
            up.addEventListener('click', () => reorder(index, -1));
            const down = node('button', '↓');
            down.title = '后移';
            down.setAttribute('aria-label', `后移 ${info.label || saved.id}`);
            down.disabled = index === shortcuts.length - 1;
            down.addEventListener('click', () => reorder(index, 1));
            const remove = node('button', '移除');
            remove.setAttribute('aria-label', `移除 ${info.label || saved.id}`);
            remove.addEventListener('click', () => removeShortcut(index));
            controls.append(up, down, remove);
            row.append(controls);
            selected.append(row);
        });

        const unused = availableItems.filter(info => !shortcuts.some(item => shortcutKey(item) === shortcutKey(info)));
        if (!unused.length) {
            available.append(node('p', availableItems.length ? '所有已检测到的功能都已添加。' : '暂未检测到可添加功能，请等扩展加载后刷新。', 'jf-empty'));
        }
        for (const source of SOURCES) {
            const group = unused.filter(info => info.source === source.id);
            if (!group.length) continue;
            available.append(node('h4', source.label, 'jf-source-title'));
            for (const info of group) {
                const row = listRow(info, false);
                const add = node('button', '添加');
                add.setAttribute('aria-label', `添加 ${info.label}`);
                add.addEventListener('click', () => addShortcut(info));
                row.append(add);
                available.append(row);
            }
        }
    }

    refresh.addEventListener('click', renderPanel);
    panelRefresh = renderPanel;
    panel.addEventListener('close', () => {
        panelRefresh = null;
        panel.remove();
        panel = null;
    });
    document.body.append(panel);
    renderPanel();
    panel.showModal();
}

function later() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
        scheduled = false;
        renderShortcuts();
        panelRefresh?.();
    });
}

function init() {
    const chat = q('#chat');
    if (!chat || q('#jf-bar')) return;

    document.addEventListener('click', blurAfterSend, true);
    bar = node('div');
    bar.id = 'jf-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'JellyFish');

    const settingsButton = node('button', '', 'jf-settings');
    settingsButton.title = 'JellyFish 设置';
    settingsButton.setAttribute('aria-label', 'JellyFish 设置');
    const medusa = node('span', '', 'jf-medusa');
    medusa.setAttribute('aria-hidden', 'true');
    settingsButton.append(medusa);
    settingsButton.addEventListener('click', openSettings);

    shortcutHost = node('div', '', 'jf-shortcuts');
    shortcutHost.setAttribute('role', 'group');
    shortcutHost.setAttribute('aria-label', 'JellyFish 快捷功能');

    const jumps = node('div', '', 'jf-jumps');
    for (const [label, strokes, action] of [
        ['跳转到楼层', 'M8 3 6 17 M14 3 12 17 M4 7h13 M3 13h13', openFloorPicker],
        ['当前楼层回顶', 'M10 16V4 M4.5 9.5 10 4l5.5 5.5', () => jump(false)],
        ['当前楼层到底部', 'M10 4v12 M4.5 10.5 10 16l5.5-5.5', () => jump(true)],
        ['上一层', 'M4.5 10 10 4.5l5.5 5.5 M4.5 15.5 10 10l5.5 5.5', () => navigate(-1, true)],
        ['下一层', 'M4.5 4.5 10 10l5.5-5.5 M4.5 10 10 15.5l5.5-5.5', () => navigate(1, true)],
    ]) {
        const button = node('button');
        button.title = label;
        button.setAttribute('aria-label', label);
        const glyph = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        glyph.setAttribute('viewBox', '0 0 20 20');
        glyph.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(glyph.namespaceURI, 'path');
        path.setAttribute('d', strokes);
        glyph.append(path);
        button.append(glyph);
        button.addEventListener('click', action);
        jumps.append(button);
    }

    const spectator = node('button', '', 'jf-spectator');
    spectator.title = '现场吐槽';
    spectator.setAttribute('aria-label', spectator.title);
    appendIcon(spectator, 'fa-solid fa-comment-dots');
    spectator.addEventListener('click', async () => {
        const floor = currentFloor(chat);
        if (!floor || !ctx().getCurrentChatId?.()) return notify('先打开一段聊天。');
        const id = ctx().getCurrentChatId();
        try {
            const { openSpectator } = await import('./spectator.js');
            if (ctx().getCurrentChatId() === id) openSpectator(Number(floor.getAttribute('mesid')), navigate, node);
        } catch {
            notify('吐槽窗口未能打开，请刷新后重试。', true);
        }
    });
    bar.append(settingsButton, spectator, shortcutHost, jumps);
    placeBar();
    renderShortcuts();

    const models = q('#model_custom_select');
    const address = q('#custom_api_url_text');
    if (models && address) {
        import('./model-search.js')
            .then(({ mountModelSearch }) => mountModelSearch(models, address, node))
            .catch(error => console.warn('小水母模型搜索加载失败', error));
    }

    const observer = new MutationObserver(later);
    for (const source of SOURCES) {
        for (const selector of source.roots) {
            const root = q(selector);
            if (root) observer.observe(root, { childList: true, subtree: true });
        }
    }
    setTimeout(later, 1500);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else init();
