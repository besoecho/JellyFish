"""Offline Chromium integration test. Requires Python Playwright and Chromium."""
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
HTML = """
<meta charset=utf-8><link rel=stylesheet href=/style.css>
<style>
html,body{margin:0} #chat{height:240px;overflow-y:auto;border:1px solid #888}
.mes{height:500px;box-sizing:border-box;border-bottom:1px solid #ccc}
#extensionsMenu{display:none}
#model_custom_select{width:100%;font-size:12px;height:24px}
</style>
<div id=chat>
    <div class=mes mesid=0>第一楼层</div>
    <div class=mes mesid=1>第二楼层</div>
</div>
<div id=form_sheld><form id=send_form><textarea id=send_textarea></textarea><button type=button id=send_but>发送</button></form></div>
<form id="custom_form">
    <input id="custom_api_url_text" value="">
    <input id="custom_model_id" value="original">
    <div class="flex-container" style="display:flex;flex-wrap:wrap">
        <select id="model_custom_select">
            <option value="">None</option>
            <option>original</option>
            <option>gemini-flash</option>
            <option>gemini-pro</option>
        </select>
    </div>
</form>
<div id=extensionsMenu>
    <div class=extension_container>
        <div id=alpha_action class="list-group-item flex-container">
            <div class="fa-solid fa-star extensionsMenuExtensionButton"></div><span>Alpha 功能</span>
        </div>
        <div id=beta_action class="list-group-item flex-container">
            <div class="fa-solid fa-flask extensionsMenuExtensionButton"></div><span>Beta 功能</span>
        </div>
    </div>
</div>
<div id=options style=display:none>
    <div class=options-content>
        <a id=option_test class=displayNone><i class="fa-solid fa-eye-slash"></i><span>左下隐藏副本</span></a>
        <a id=option_test><i class="fa-solid fa-bars"></i><span>左下测试</span></a>
    </div>
</div>
<script>
window.calls=[];
window.notices=[];
window.modelChanges=[];
window.sent=[];
document.querySelector('#send_but').onclick = () => sent.push([
    document.querySelector('#custom_model_id').value,
    document.querySelector('#send_textarea').value,
]);
document.querySelector('#model_custom_select').onchange = function () {
    modelChanges.push(this.value);
    document.querySelector('#custom_model_id').value = this.value;
};
const c={extensionSettings:{jellyfish:{shortcuts:[{id:'extension_test',source:'extensions',label:'扩展测试',icon:'fa-solid fa-cubes'}]}},saveSettingsDebounced(){this.saved=(this.saved||0)+1;sessionStorage.setItem('settings',JSON.stringify(this.extensionSettings.jellyfish));}};
Object.assign(c.extensionSettings.jellyfish, JSON.parse(sessionStorage.getItem('settings') || '{}'));
window.SillyTavern={getContext:()=>c};
window.toastr={info:(m)=>notices.push(m),error:(m)=>notices.push(m)};
for(const [id,name] of [['alpha_action','alpha'],['beta_action','beta']]) {
    document.getElementById(id).addEventListener('click',()=>calls.push(name));
}
const optionCopies=document.querySelectorAll('#options #option_test');
optionCopies[0].addEventListener('click',()=>calls.push('hidden-options'));
optionCopies[1].addEventListener('click',()=>calls.push('options'));
</script>
<script type=module src=/index.js></script>
"""


class Server(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path == '/script.js':
            payload = b'export const showMoreMessages = count => window.loadEarlierFloors(count);'
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript')
            self.end_headers()
            self.wfile.write(payload)
            return
        if self.path == '/fixture':
            payload = HTML.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', len(payload))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()


server = ThreadingHTTPServer(('127.0.0.1', 0), Server)
threading.Thread(target=server.serve_forever, daemon=True).start()
base = 'http://127.0.0.1:' + str(server.server_port)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None, args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, reduced_motion='reduce')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base + '/fixture')

    expect(page.locator('#jf-bar')).to_be_visible()
    assert page.locator('#jf-bar + #chat').count() == 1
    assert page.locator('#jf-bar').bounding_box()['height'] <= 25
    expect(page.get_by_role('button', name='当前楼层回顶')).to_be_visible()
    expect(page.get_by_role('button', name='当前楼层到底部')).to_be_visible()
    expect(page.locator('.jf-jumps button svg path')).to_have_count(5)
    assert page.locator('.jf-jumps').evaluate("e=>getComputedStyle(e).gap") == '0px'
    assert page.locator('.jf-jumps').evaluate("e=>getComputedStyle(e).marginRight") == '2px'
    assert page.locator('.jf-jumps').evaluate("e=>getComputedStyle(e).borderLeftWidth") == '0px'
    assert page.locator('.jf-shortcuts').evaluate("e=>getComputedStyle(e).gap") == '0px'
    for name in ['当前楼层回顶', '当前楼层到底部']:
        box = page.get_by_role('button', name=name).bounding_box()
        assert box['width'] == 21 and box['height'] <= 25
    assert page.evaluate("c.extensionSettings.jellyfish.shortcuts.length") == 0

    page.get_by_role('button', name='JellyFish 设置').click()
    expect(page.locator('.jf-panel[open]')).to_be_visible()
    placement = page.get_by_role('group', name='横栏位置')
    expect(page.locator('.jf-settings-panel section > :first-child')).to_have_accessible_name('横栏位置')
    expect(placement.get_by_label('页面顶部')).to_be_checked()
    placement.get_by_label('输入框上方').check()
    expect(page.locator('#jf-bar + #form_sheld')).to_have_count(1)
    page.reload()
    expect(page.locator('#jf-bar + #form_sheld')).to_have_count(1)
    page.get_by_role('button', name='JellyFish 设置').click()
    expect(placement.get_by_label('输入框上方')).to_be_checked()
    placement.get_by_label('页面顶部').check()
    expect(page.locator('#jf-bar + #chat')).to_have_count(1)
    expect(page.locator('#jf-bar')).to_have_count(1)
    expect(page.locator('.jf-source-title')).to_have_text(['魔法棒', '左下菜单'])
    page.get_by_role('button', name='添加 Alpha 功能').click()
    page.get_by_role('button', name='添加 Beta 功能').click()
    expect(page.locator('.jf-shortcut')).to_have_count(2)
    assert page.evaluate("c.extensionSettings.jellyfish.shortcuts.map(x=>x.id).join(',')") == 'alpha_action,beta_action'
    page.get_by_role('button', name='后移 Alpha 功能').click()
    assert page.evaluate("c.extensionSettings.jellyfish.shortcuts.map(x=>x.id).join(',')") == 'beta_action,alpha_action'
    page.locator('.jf-panel').get_by_role('button', name='关闭', exact=True).click()

    expect(page.locator('.jf-shortcut')).to_have_count(2)
    assert page.locator('.jf-shortcut').evaluate_all("nodes=>nodes.map(x=>x.dataset.shortcutId).join(',')") == 'beta_action,alpha_action'
    page.locator('[data-shortcut-id=alpha_action]').click()
    assert page.evaluate('calls.join(",")') == 'alpha'
    expect(page.locator('#extensionsMenu')).to_be_hidden()

    page.get_by_role('button', name='JellyFish 设置').click()
    page.get_by_role('button', name='移除 Beta 功能').click()
    page.locator('.jf-panel').get_by_role('button', name='关闭', exact=True).click()
    expect(page.locator('.jf-shortcut')).to_have_count(1)
    assert page.evaluate('c.saved') >= 4

    # Removing the original extension marks the shortcut missing without deleting its configuration.
    page.evaluate("document.getElementById('alpha_action').remove()")
    expect(page.locator('[data-shortcut-id=alpha_action]')).to_have_attribute('aria-disabled', 'true')
    expect(page.locator('[data-shortcut-id=alpha_action]')).to_be_disabled()
    assert page.evaluate('calls.length') == 1

    # A late third-party wand entry is discovered without reloading JellyFish.
    page.evaluate("""() => {
        const item=document.createElement('div');item.id='late_action';item.className='list-group-item';
        item.innerHTML='<div class="fa-solid fa-moon extensionsMenuExtensionButton"></div><span>晚加载功能</span>';
        item.onclick=()=>calls.push('late');document.querySelector('#extensionsMenu .extension_container').append(item);
    }""")
    page.get_by_role('button', name='JellyFish 设置').click()
    page.get_by_role('button', name='添加 晚加载功能').click()
    page.locator('.jf-panel').get_by_role('button', name='关闭', exact=True).click()
    page.locator('[data-shortcut-id=late_action]').click()
    assert page.evaluate('calls.at(-1)') == 'late'
    expect(page.locator('.jf-shortcut')).to_have_count(2)

    # The lower-left options menu exposes independently addressable actions.
    page.get_by_role('button', name='JellyFish 设置').click()
    expect(page.get_by_role('button', name='添加 左下测试')).to_have_count(1)
    expect(page.get_by_role('button', name='添加 左下隐藏副本')).to_have_count(0)
    expect(page.get_by_role('button', name='添加 扩展测试')).to_have_count(0)
    page.get_by_role('button', name='添加 左下测试').click()
    page.locator('.jf-panel').get_by_role('button', name='关闭', exact=True).click()
    page.locator('[data-shortcut-id=option_test]').click()
    assert page.evaluate('calls.at(-1)') == 'options'
    assert page.evaluate("c.extensionSettings.jellyfish.shortcuts.find(x=>x.id==='option_test').source") == 'options'
    expect(page.locator('.jf-shortcut')).to_have_count(3)

    # If only the hidden duplicate remains, the shortcut must not invoke it or masquerade as available.
    page.evaluate("document.querySelectorAll('#options #option_test')[1].remove()")
    expect(page.locator('[data-shortcut-id=option_test]')).to_be_disabled()
    assert page.evaluate('calls.at(-1)') == 'options'

    # Down scrolls the current floor, not necessarily the latest floor; up returns its top to the chat top.
    page.get_by_role('button', name='当前楼层到底部').click()
    assert page.locator('#chat').evaluate('e=>e.scrollTop') > 200
    page.evaluate("document.getElementById('chat').scrollTop=520")
    expected_scroll = page.evaluate("""() => {const chat=document.getElementById('chat'),mes=chat.querySelector('.mes[mesid="1"]');
        return chat.scrollTop+mes.getBoundingClientRect().top-chat.getBoundingClientRect().top;}""")
    page.get_by_role('button', name='当前楼层回顶').click()
    actual_scroll = page.locator('#chat').evaluate('e=>e.scrollTop')
    assert abs(actual_scroll - expected_scroll) <= 1, (actual_scroll, expected_scroll)

    # The fixed navigation buttons remain visible and clickable on the narrow viewport.
    for name in ['当前楼层回顶', '当前楼层到底部']:
        button = page.get_by_role('button', name=name)
        box = button.bounding_box()
        assert box and 0 <= box['x'] and box['x'] + box['width'] <= 390
        assert button.evaluate("e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===e||e.contains(hit);}")

    jumps = page.locator('.jf-jumps button')
    assert jumps.evaluate_all("xs=>xs.map(x=>x.title)") == ['跳转到楼层', '当前楼层回顶', '当前楼层到底部', '上一层', '下一层']
    assert page.locator('.jf-jumps').evaluate('e=>getComputedStyle(e).boxShadow') == 'none'

    # Mimic a truncated conversation whose last three short floors fit together.
    page.evaluate("""() => {
        const chat=document.querySelector('#chat');
        chat.replaceChildren();
        c.chat=Array(8).fill({});
        function floor(id) {
            const e=document.createElement('div');
            e.className='mes'; e.setAttribute('mesid',id); e.textContent='#'+id;
            if(id>=5) e.style.height='40px';
            return e;
        }
        for(let i=3;i<8;i++) chat.append(floor(i));
        chat.scrollTop=0;
        window.loads=[];
        window.loadEarlierFloors=async count=>{
            loads.push(count);
            const first=Number(chat.firstElementChild.getAttribute('mesid'));
            for(let i=first-1;i>=first-count;i--) chat.prepend(floor(i));
        };
    }""")
    previous = page.get_by_role('button', name='上一层', exact=True)
    following = page.get_by_role('button', name='下一层', exact=True)
    selected = page.locator('.jf-floor-target')
    previous.click()
    expect(selected).to_have_attribute('mesid', '2')
    assert page.evaluate('loads') == [1]
    picker = page.get_by_role('button', name='跳转到楼层')
    picker.click()
    dialog = page.get_by_role('dialog', name='跳转到楼层')
    field = dialog.get_by_role('textbox')
    field.fill('8')
    field.press('Enter')
    expect(dialog).to_be_visible()
    field.fill('0')
    field.press('Enter')
    expect(dialog).to_have_count(0)
    expect(selected).to_have_attribute('mesid', '0')
    assert page.evaluate('loads') == [1, 2]
    previous.click()
    expect(selected).to_have_attribute('mesid', '0')
    following.evaluate('(b)=>{b.click();b.click();}')
    expect(selected).to_have_attribute('mesid', '2')
    picker.click()
    field.fill('5')
    dialog.get_by_role('button', name='跳转', exact=True).click()
    expect(selected).to_have_attribute('mesid', '5')
    for expected in ['6', '7', '7']:
        following.click()
        expect(selected).to_have_attribute('mesid', expected)
    previous.click()
    expect(selected).to_have_attribute('mesid', '6')
    picker.click()
    dialog.get_by_role('button', name='取消').click()
    expect(dialog).to_have_count(0)
    expect(selected).to_have_attribute('mesid', '6')
    page.evaluate("document.querySelector('#chat').scrollTop=510")
    following.click()
    expect(selected).to_have_attribute('mesid', '2')

    address = page.locator('#custom_api_url_text')
    address.fill(base + '/v1?secret=private')
    native = page.locator('#model_custom_select')
    native.evaluate('e => e.replaceChildren(...Array.from(e.options))')
    search = page.get_by_label('搜索模型')
    results = page.locator('.jf-model-results')
    link = page.get_by_role('link', name='价目表')
    expect(link).to_have_attribute('href', base + '/pricing')
    expect(link).to_have_attribute('target', '_blank')
    expect(search).to_have_css('font-size', '12px')
    assert search.bounding_box()['y'] >= native.bounding_box()['y'] + 24
    assert search.bounding_box()['height'] == link.bounding_box()['height'] == 24
    native.evaluate("e => {e.style.height='28px'; e.style.fontSize='14px'}")
    expect(search).to_have_css('font-size', '14px')
    expect(search).to_have_css('height', '28px')
    assert page.locator('.jf-model-search').evaluate('e => e.scrollWidth <= e.clientWidth')
    page.evaluate("() => { window.fetchCalls = []; window.fetch = url => fetchCalls.push(url); }")
    search.fill('FLASH  Gemini')
    expect(results.locator('button')).to_have_count(1)
    expect(results).to_have_text('gemini-flash')
    search.press('Enter')
    search.fill('gemini')
    expect(results.locator('button')).to_have_count(2)
    expect(native.locator('option')).to_have_count(4)
    expect(page.locator('#custom_model_id')).to_have_value('original')
    assert page.evaluate('modelChanges.length') == 0
    page.locator('#send_textarea').fill('测试')
    page.locator('#send_but').click()
    assert page.evaluate('sent') == [['original', '测试']]
    results.get_by_text('gemini-flash').click()
    expect(native).to_have_value('gemini-flash')
    assert page.evaluate('modelChanges') == ['gemini-flash']
    expect(results).to_be_hidden()
    expect(link).to_be_visible()

    address.fill('https://two.test/v1')
    expect(link).to_have_attribute('href', 'https://two.test/pricing')
    native.evaluate("e => e.replaceChildren(new Option('gemini-pro'), new Option('other'))")
    search.fill('pro')
    results.get_by_text('gemini-pro').click()
    expect(page.locator('#custom_model_id')).to_have_value('gemini-pro')
    page.locator('#send_but').click()
    assert page.evaluate('sent.at(-1)') == ['gemini-pro', '测试']
    address.fill('https://openrouter.ai/api/v1')
    expect(link).to_have_attribute('href', 'https://openrouter.ai/models')
    address.fill('')
    assert page.locator('.jf-model-pricing').get_attribute('href') is None
    assert page.evaluate('fetchCalls') == []
    address.fill(base + '/v1')
    with page.expect_popup() as popup:
        link.click()
    expect(popup.value).to_have_url(base + '/pricing')
    popup.value.close()
    assert not errors, errors
    browser.close()

server.shutdown()
print('PASS · shortcuts, navigation, model search, compact price link, provider changes and send isolation')
