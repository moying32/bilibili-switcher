const save = document.querySelector('#save');
const add = document.querySelector('#add');
const open = document.querySelector('#open');
const list = document.querySelector('#accounts');
const session = document.querySelector('#session');
const status = document.querySelector('#status');
const empty = document.querySelector('#empty');
let tabId;
let state;
let busy = false;

async function request(action, uid) {
  const result = await chrome.runtime.sendMessage({ action, uid, tabId });
  if (!result?.ok) throw new Error(result?.message || '扩展暂时无法响应，请重新打开菜单。');
  return result.data;
}

function notice(text, error = false) {
  status.textContent = text;
  status.hidden = !text;
  status.classList.toggle('error', error);
}

function button(text, cssClass, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = cssClass;
  element.textContent = text;
  element.addEventListener('click', onClick);
  return element;
}

function render() {
  if (!state) return;
  const { ready, signedIn, currentUid, accounts } = state;
  const current = accounts.find(account => account.uid === currentUid);
  session.textContent = !ready ? '请在 B 站网页打开此菜单' : signedIn
    ? `当前账号：${current?.name || (currentUid ? `UID ${currentUid}` : '已登录')}`
    : '当前未登录';
  save.hidden = !ready;
  add.hidden = !ready;
  open.hidden = ready;
  save.disabled = busy || !signedIn;
  add.disabled = busy;
  open.disabled = busy;
  empty.hidden = Boolean(accounts.length);
  list.replaceChildren();
  for (const account of accounts) {
    const active = account.uid === currentUid;
    const row = document.createElement('li');
    row.classList.toggle('active', active);
    const identity = document.createElement('div');
    identity.className = 'identity';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = account.name;
    name.title = account.name;
    const uid = document.createElement('div');
    uid.className = 'uid';
    uid.textContent = `UID ${account.uid}`;
    identity.append(name, uid);
    const change = button(active ? '使用中' : account.expired ? '已过期' : '切换', 'row-button',
      () => run('switch', account.uid));
    change.disabled = busy || !ready || active || account.expired;
    change.setAttribute('aria-label', `${change.textContent} · ${account.name}`);
    const forget = button('移除', 'row-button forget', () => run('forget', account.uid));
    forget.disabled = busy;
    forget.setAttribute('aria-label', `移除 ${account.name} 的保存记录`);
    row.append(identity, change, forget);
    list.append(row);
  }
}

async function run(action, uid) {
  if (busy) return;
  busy = true;
  notice(action === 'switch' ? '正在切换并验证登录…' : '正在处理…');
  render();
  try {
    const result = await request(action, uid);
    if (action === 'save') notice(`已保存 ${result.name}`);
    if (action === 'switch') notice(`已切换到 ${result.name}`);
    if (action === 'add') notice('请在 B 站登录另一个账号，登录后回来点「保存当前账号」。');
    if (action === 'forget') notice('已移除保存记录。');
    state = await request('list');
  } catch (error) {
    notice(error.message, true);
    state = await request('list').catch(() => state);
  } finally {
    busy = false;
    render();
  }
}

save.addEventListener('click', () => run('save'));
add.addEventListener('click', () => run('add'));
open.addEventListener('click', async () => {
  try {
    await chrome.tabs.create({ url: 'https://www.bilibili.com/' });
    window.close();
  } catch {
    notice('打开失败，请手动访问 B 站后重试。', true);
  }
});

(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
    state = await request('list');
    render();
  } catch (error) {
    session.textContent = '暂时无法读取登录状态';
    notice(error.message, true);
  }
})();
