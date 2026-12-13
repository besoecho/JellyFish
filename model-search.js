function publicSite(address) {
    try {
        const url = new URL(address);
        if (['https:', 'http:'].includes(url.protocol)) return url.origin;
    } catch {
        // A partial address is normal while editing the connection.
    }
    return '';
}

function validPrice(value) {
    return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== ''))
        && Number.isFinite(Number(value)) && Number(value) >= 0;
}

function dollars(value) {
    return '$' + Number(value.toPrecision(7));
}

function tokenPrice(input, output) {
    return `输入 ${dollars(input)} · 输出 ${dollars(output)} / 百万 tokens`;
}

function priceLabel(row, group, ratio) {
    if (!row) return '暂无价格';
    const groups = row.enable_groups ?? row.enable_group;
    if (group && Array.isArray(groups) && groups.length && !groups.includes('all') && !groups.includes(group)) {
        return '该分组未列出此模型';
    }
    if (row.billing_expr || row.billing_mode || row.billing_plugin_variants?.length) return '特殊计费 · 见本站价目表';
    if (row.quota_type === 1 && validPrice(row.model_price)) {
        return dollars(row.model_price * ratio) + ' / 次';
    }
    if (row.quota_type === 0 && validPrice(row.model_ratio) && validPrice(row.completion_ratio)) {
        // New API expresses the base input rate in units of USD 2 per million tokens.
        const input = row.model_ratio * 2 * ratio;
        return tokenPrice(input, input * row.completion_ratio);
    }
    return '暂无价格';
}

async function getPrices(site, signal) {
    const router = site === 'https://openrouter.ai';
    const response = await fetch(site + (router ? '/api/v1/models' : '/api/pricing'), {
        signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw Error('查价失败');
    const result = await response.json();
    if (result.success === false || !Array.isArray(result.data)) throw Error('没有公开价目');
    const prices = new Map();
    for (const row of result.data) {
        if (router) {
            const { prompt, completion } = row?.pricing ?? {};
            if (row?.id && validPrice(prompt) && validPrice(completion)) {
                prices.set(row.id, tokenPrice(prompt * 1e6, completion * 1e6));
            }
        } else if (row?.model_name) {
            prices.set(row.model_name, row);
        }
    }
    const groups = Object.entries(result.group_ratio ?? {}).filter(([name, ratio]) => name && validPrice(ratio));
    return { prices, groups };
}

export function mountModelSearch(models, address, node) {
    const box = node('div', '', 'jf-model-search');
    const top = node('div', '', 'jf-model-line');
    const search = node('input', '', 'text_pole');
    search.type = 'search';
    search.autocomplete = 'off';
    search.placeholder = '搜索模型，如 gemini flash';
    search.setAttribute('aria-label', '搜索模型');
    const toggle = node('button', '查价');
    top.append(search, toggle);
    const panel = node('div', '', 'jf-model-panel');
    panel.hidden = true;
    const info = node('div', '', 'jf-model-line');
    const summary = node('small');
    summary.setAttribute('role', 'status');
    const link = node('a', '本站价目表');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    info.append(summary, link);
    const group = node('select', '', 'text_pole');
    group.setAttribute('aria-label', '参考价分组');
    const list = node('div', '', 'jf-model-results');
    panel.append(info, group, list);
    box.append(top, panel);
    const container = models.parentElement;
    if (container.matches('.flex-container') && container.childElementCount === 1) container.before(box);
    else models.before(box);

    let options = [];
    let catalog;
    let pending;
    let limit = 50;
    let listAddress = address.value.trim();

    function render() {
        if (panel.hidden) return;
        if (address.value.trim() !== listAddress) {
            summary.textContent = '地址已更换，请重新连接获取模型';
            list.replaceChildren();
            group.hidden = true;
            return;
        }
        const words = search.value.trim().toLowerCase().split(/\s+/);
        const matches = options.filter(item => words.every(word => item.key.includes(word)));
        const count = matches.length + ' 个模型';
        let note = '暂无价格';
        if (pending) note = '查价中…';
        else if (catalog?.prices.size) note = '美元参考价';
        summary.textContent = options.length ? count + ' · ' + note : '请先连接中转站获取模型';
        const ratio = Number(group.selectedOptions[0]?.dataset.ratio ?? 1);
        const rows = document.createDocumentFragment();
        for (const { option } of matches.slice(0, limit)) {
            const row = node('button');
            const price = catalog?.prices.get(option.value);
            row.append(node('span', option.value));
            const label = typeof price === 'string' ? price : priceLabel(price, group.value, ratio);
            row.append(node('small', pending ? '查价中…' : label));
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
        pending?.abort();
        pending = null;
        panel.hidden = true;
        toggle.textContent = '查价';
        search.value = '';
        list.replaceChildren();
    }

    async function open() {
        if (!panel.hidden) return;
        panel.hidden = false;
        toggle.textContent = '收起';
        limit = 50;
        list.scrollTop = 0;
        const base = address.value.trim();
        const site = publicSite(base);
        link.hidden = !site;
        link.href = site === 'https://openrouter.ai' ? site + '/models' : site + '/pricing';
        catalog = null;
        group.hidden = true;
        group.replaceChildren(new Option('基础价 ×1', ''));
        if (base !== listAddress || !site || !options.length) return render();
        const request = new AbortController();
        pending = request;
        render();
        const timeout = setTimeout(() => request.abort(), 7000);
        try {
            const data = await getPrices(site, request.signal);
            if (request !== pending || address.value.trim() !== base) return;
            catalog = data;
            for (const [name, ratio] of data.groups) {
                const option = new Option(name + ' ×' + ratio, name);
                option.dataset.ratio = ratio;
                group.append(option);
            }
            group.hidden = !data.groups.length;
        } catch {
            // Search stays available when the site blocks cross-origin pricing requests.
        } finally {
            clearTimeout(timeout);
            if (request === pending) {
                pending = null;
                if (address.value.trim() !== base) close();
                else render();
            }
        }
    }

    function syncOptions() {
        listAddress = address.value.trim();
        options = Array.from(models.options)
            .filter(option => option.value && !option.disabled)
            .map(option => ({ option, key: option.value.toLowerCase() }));
        if (!panel.hidden) {
            const query = search.value;
            close();
            search.value = query;
            open();
        }
    }

    search.onfocus = open;
    search.oninput = () => {
        limit = 50;
        list.scrollTop = 0;
        if (panel.hidden) open();
        else render();
    };
    search.onkeydown = event => {
        if (event.key === 'Enter') event.preventDefault();
        if (event.key === 'Escape') close();
    };
    toggle.onclick = () => panel.hidden ? open() : close();
    group.onchange = render;
    models.addEventListener('change', close);
    // Connection profiles can trigger synthetic jQuery events.
    if (window.jQuery) window.jQuery(address).on('input.jellyfish change.jellyfish', close);
    else {
        address.addEventListener('input', close);
        address.addEventListener('change', close);
    }
    new MutationObserver(syncOptions).observe(models, { childList: true, subtree: true });
    syncOptions();
}
