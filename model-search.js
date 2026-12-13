function pricePage(address) {
    try {
        const url = new URL(address);
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            return url.origin + (url.hostname === 'openrouter.ai' ? '/models' : '/pricing');
        }
    } catch {
        // An address may be incomplete while the user edits it.
    }
    return '';
}

export function mountModelSearch(models, address, node) {
    const box = node('div', '', 'jf-model-search');
    const top = node('div', '', 'jf-model-line');
    const search = node('input', '', 'text_pole');
    search.type = 'search';
    search.autocomplete = 'off';
    search.placeholder = '搜索模型';
    search.setAttribute('aria-label', '搜索模型');

    const link = node('a', '价目表', 'jf-model-pricing');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    top.append(search, link);

    const panel = node('div', '', 'jf-model-panel');
    panel.hidden = true;
    const info = node('div', '', 'jf-model-line');
    const summary = node('small');
    summary.setAttribute('role', 'status');
    const collapse = node('button', '收起');
    info.append(summary, collapse);
    const list = node('div', '', 'jf-model-results');
    panel.append(info, list);
    box.append(top, panel);
    const container = models.parentElement;
    if (container.matches('.flex-container') && container.childElementCount === 1) container.after(box);
    else models.after(box);

    // The API drawer can be hidden at startup and resized by the user's theme.
    new ResizeObserver(() => {
        if (!models.offsetHeight) return;
        box.style.fontSize = getComputedStyle(models).fontSize;
        top.style.height = models.offsetHeight + 'px';
    }).observe(models);

    function updateLink() {
        const href = pricePage(address.value);
        if (href) link.href = href;
        else link.removeAttribute('href');
    }

    let options = [];
    let limit = 50;
    let listAddress;

    function render() {
        if (address.value.trim() !== listAddress) {
            summary.textContent = '地址已更换，请重新连接获取模型';
            list.replaceChildren();
            return;
        }
        const words = search.value.trim().toLowerCase().split(/\s+/);
        const matches = options.filter(item => words.every(word => item.key.includes(word)));
        summary.textContent = options.length ? matches.length + ' 个模型' : '请先连接中转站获取模型';
        const rows = document.createDocumentFragment();
        for (const { option } of matches.slice(0, limit)) {
            const row = node('button', option.value);
            row.onclick = () => {
                if (models.disabled || option.disabled || !models.contains(option) || address.value.trim() !== listAddress) return;
                models.value = option.value;
                models.dispatchEvent(new Event('change', { bubbles: true }));
            };
            rows.append(row);
        }
        if (matches.length > limit) {
            const more = node('button', '再显示 50 个');
            more.onclick = () => {
                limit += 50;
                render();
            };
            rows.append(more);
        }
        list.replaceChildren(rows);
    }

    function close() {
        panel.hidden = true;
        search.value = '';
        list.replaceChildren();
    }

    function showResults() {
        panel.hidden = false;
        limit = 50;
        list.scrollTop = 0;
        render();
    }

    function syncOptions() {
        listAddress = address.value.trim();
        options = Array.from(models.options)
            .filter(option => option.value && !option.disabled)
            .map(option => ({ option, key: option.value.toLowerCase() }));
        updateLink();
        if (!panel.hidden) showResults();
    }

    search.onfocus = showResults;
    search.oninput = showResults;
    search.onkeydown = event => {
        if (event.key === 'Enter') event.preventDefault();
        if (event.key === 'Escape') close();
    };
    collapse.onclick = close;
    models.addEventListener('change', close);
    function onAddressChange() {
        close();
        updateLink();
    }

    // Connection profiles can trigger synthetic jQuery events or set the value silently.
    if (window.jQuery) window.jQuery(address).on('input.jellyfish change.jellyfish', onAddressChange);
    else {
        address.addEventListener('input', onAddressChange);
        address.addEventListener('change', onAddressChange);
    }
    link.onpointerdown = updateLink;
    link.onclick = updateLink;
    new MutationObserver(syncOptions).observe(models, { childList: true, subtree: true });
    syncOptions();
}
