const HOME = 'https://www.bilibili.com/';
const NAV = 'https://api.bilibili.com/x/web-interface/nav';
const SITE = 'https://*.bilibili.com/*';
const LOGIN_COOKIES = new Set(['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid', 'bili_ticket', 'bili_ticket_expires']);
const STORAGE_KEY = 'accounts';

const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
let queue = Promise.resolve();

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('popup.html')) return;
  const job = queue.then(() => handle(message));
  queue = job.catch(() => {});
  job.then(
    data => respond({ ok: true, data }),
    error => respond({ ok: false, message: error instanceof UserError ? error.message : '操作失败，请关闭菜单后重试。' })
  );
  return true;
});

class UserError extends Error {}

function isHomeTab(tab) {
  return tab?.url?.startsWith(HOME) && !tab.incognito;
}

function cookieUid(cookies) {
  const ids = new Set(cookies.filter(cookie => cookie.name === 'DedeUserID').map(cookie => cookie.value));
  const [uid] = ids;
  return ids.size === 1 && /^\d+$/.test(uid) ? uid : null;
}

function hasSession(cookies) {
  return cookies.some(cookie => cookie.name === 'SESSDATA' && cookie.value &&
    (cookie.expirationDate === undefined || cookie.expirationDate > Date.now() / 1000));
}

async function readCookies(storeId) {
  const cookies = await chrome.cookies.getAll({ domain: 'bilibili.com', storeId });
  return cookies.filter(cookie => LOGIN_COOKIES.has(cookie.name) && !cookie.partitionKey);
}

function cookieDetails(cookie, storeId) {
  const host = cookie.domain.replace(/^\./, '');
  const details = {
    url: `https://${host}${cookie.path}`,
    name: cookie.name,
    path: cookie.path,
    value: cookie.value,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    storeId
  };
  if (!cookie.hostOnly) details.domain = cookie.domain;
  if (cookie.expirationDate !== undefined) details.expirationDate = cookie.expirationDate;
  return details;
}

function cookieKey(cookie) {
  return JSON.stringify([cookie.domain, cookie.hostOnly, cookie.path, cookie.name]);
}

async function replaceCookies(storeId, desired) {
  const now = Date.now() / 1000;
  const before = new Map((await readCookies(storeId)).map(cookie => [cookieKey(cookie), cookie]));
  const after = new Map(desired.filter(cookie =>
    cookie.expirationDate === undefined || cookie.expirationDate > now
  ).map(cookie => [cookieKey(cookie), cookie]));

  for (const [key, cookie] of before) {
    if (after.has(key)) continue;
    // Expire this exact entry, even if another entry shares its name.
    await chrome.cookies.set({ ...cookieDetails(cookie, storeId), value: '', expirationDate: 1 });
  }
  for (const [key, cookie] of after) {
    const existing = before.get(key);
    const details = cookieDetails(cookie, storeId);
    if (existing && JSON.stringify(cookieDetails(existing, storeId)) === JSON.stringify(details)) continue;
    const written = await chrome.cookies.set(details);
    if (!written || written.value !== cookie.value || cookieKey(written) !== key) {
      throw new UserError('Chrome 未能完整恢复登录 Cookie，已恢复切换前的状态。');
    }
  }
}

async function refreshToken(tabId, next) {
  const [response] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (token, write) => {
      if (location.origin !== 'https://www.bilibili.com') return undefined;
      const key = 'ac_time_value';
      if (write) {
        if (token === null) localStorage.removeItem(key);
        else localStorage.setItem(key, token);
      }
      return localStorage.getItem(key);
    },
    args: [next ?? null, next !== undefined]
  });
  if (response?.result === undefined) throw new UserError('请等 B 站页面加载完成后再试。');
  return response.result;
}

function parseIdentity(body) {
  if (body?.code === -101 || (body?.code === 0 && body.data?.isLogin === false)) return null;
  if (body?.code === 0 && body.data?.isLogin && /^\d+$/.test(String(body.data.mid))) {
    return { uid: String(body.data.mid), name: String(body.data.uname || body.data.mid) };
  }
  return undefined;
}

function verificationUrl() {
  return `${NAV}?_=${crypto.randomUUID()}`;
}

async function identify(tabId) {
  let pageAccount;
  try {
    const [response] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: async url => {
        if (location.origin !== 'https://www.bilibili.com') return undefined;
        const response = await fetch(url, {
          credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(3500)
        });
        return response.json();
      },
      args: [verificationUrl()]
    });
    pageAccount = parseIdentity(response?.result);
    if (pageAccount) return pageAccount;
  } catch {
    // Independently repeat the check if the page cannot verify the session.
  }

  let workerAccount;
  try {
    const response = await fetch(verificationUrl(), {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(3500)
    });
    workerAccount = parseIdentity(await response.json());
    if (workerAccount) return workerAccount;
  } catch {
    // Keep transport problems distinct from a signed-out response.
  }

  if (pageAccount === null && workerAccount === null) return null;
  throw new UserError('暂时无法确认 B 站登录状态，请稍后重试。');
}

async function checkRestoredSession(storeId, target) {
  const restored = await chrome.cookies.getAll({ url: NAV, storeId });
  const desired = new Set(target.cookies.filter(cookie => cookie.name === 'SESSDATA').map(cookie => cookie.value));
  const sent = restored.filter(cookie => cookie.name === 'SESSDATA');
  if (!sent.length || sent.some(cookie => !desired.has(cookie.value)) || cookieUid(restored) !== target.uid) {
    throw new UserError('目标账号的 Cookie 缺失或作用域不一致，已恢复原账号。请重新登录目标账号并保存。');
  }
}

function saveAccount(accounts, account) {
  const index = accounts.findIndex(item => item.uid === account.uid);
  if (index === -1) accounts.unshift(account);
  else accounts[index] = account;
  return chrome.storage.local.set({ [STORAGE_KEY]: accounts });
}

async function reloadSite(storeId) {
  const store = (await chrome.cookies.getAllCookieStores()).find(item => item.id === storeId);
  const tabs = await chrome.tabs.query({ url: SITE });
  await Promise.allSettled(tabs.filter(tab => store?.tabIds.includes(tab.id)).map(tab => chrome.tabs.reload(tab.id)));
}

async function handle(message) {
  await storageReady;
  const { [STORAGE_KEY]: accounts = [] } = await chrome.storage.local.get(STORAGE_KEY);
  const { action, uid, tabId } = message;
  if (action === 'forget') {
    await chrome.storage.local.set({ [STORAGE_KEY]: accounts.filter(item => item.uid !== uid) });
    return;
  }
  if (!['list', 'save', 'switch', 'add'].includes(action)) return;

  const tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  const store = isHomeTab(tab) && (await chrome.cookies.getAllCookieStores()).find(item => item.tabIds.includes(tabId));
  if (action === 'list') {
    const cookies = store ? await readCookies(store.id) : [];
    return {
      ready: Boolean(store), signedIn: hasSession(cookies), currentUid: hasSession(cookies) ? cookieUid(cookies) : null,
      accounts: accounts.map(account => ({ uid: account.uid, name: account.name, expired: !hasSession(account.cookies) }))
    };
  }
  if (!store) throw new UserError('请先打开 B 站网页。');

  const previousCookies = await readCookies(store.id);
  const signedIn = hasSession(previousCookies);
  const previousToken = await refreshToken(tabId);
  const target = action === 'switch' ? accounts.find(item => item.uid === uid) : null;
  if (action === 'switch' && (!target || !hasSession(target.cookies))) {
    throw new UserError('这条登录记录已过期，请重新登录并保存。');
  }

  if (action === 'save' || (action === 'add' && signedIn)) {
    if (!signedIn) throw new UserError('请先在 B 站登录，然后保存当前账号。');
    const account = await identify(tabId);
    if (account) {
      if (cookieUid(previousCookies) !== account.uid) throw new UserError('登录状态刚有变化，请刷新 B 站后重试。');
      await saveAccount(accounts, { ...account, cookies: previousCookies, refreshToken: previousToken });
      if (action === 'save') return { name: account.name };
    } else if (action === 'save') {
      throw new UserError('B 站确认当前会话已退出，请点「添加其他账号」后重新登录。');
    }
  }

  if (target) {
    // Keep any refreshed credentials from the account currently in use.
    const current = signedIn && accounts.find(item => item.uid === cookieUid(previousCookies));
    if (current && current.uid !== target.uid) {
      await saveAccount(accounts, { ...current, cookies: previousCookies, refreshToken: previousToken });
    }
  }

  try {
    await replaceCookies(store.id, target?.cookies ?? []);
    await refreshToken(tabId, target?.refreshToken ?? null);
    if (target) {
      await checkRestoredSession(store.id, target);
      const verified = await identify(tabId);
      if (!verified) throw new UserError('B 站返回目标账号未登录，已恢复原账号。请重新登录目标账号并保存。');
      if (verified.uid !== target.uid) throw new UserError('B 站返回了不同账号，已恢复原账号。请刷新网页后重试。');
    } else if (hasSession(await readCookies(store.id))) {
      throw new UserError('清理当前登录状态失败，请重试。');
    }
  } catch (error) {
    try {
      await replaceCookies(store.id, previousCookies);
      await refreshToken(tabId, previousToken);
      await reloadSite(store.id);
    } catch {
      throw new UserError('操作中断，恢复失败。请刷新 B 站页面后检查登录状态。');
    }
    if (error instanceof UserError) throw error;
    throw new UserError('切换失败，已恢复原登录状态。');
  }

  await reloadSite(store.id);
  return target ? { name: target.name } : {};
}
