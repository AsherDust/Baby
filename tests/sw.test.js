/* global load, print, readFile, drainMicrotasks */
// service worker 的测试：假的缓存、网络和定时器，看每个请求是从缓存还是网络拿的
let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (e) {
    failures.push(`✗ ${name}\n    ${e.message}`);
  }
}

function eq(actual, expected, label = '') {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label} 期望 ${b}，实际 ${a}`);
}

// ---------- 假的环境 ----------

const ORIGIN = 'https://baby.test';
const pathOf = (url) => url.replace(ORIGIN, '').replace(/^\//, '');
const keyOf = (url) => pathOf(url).replace(/\?.*$/, '');
// 和真的 Response 一样，内容只能读一次：读过（交给页面、存进缓存、text()）之后再 clone 或 text 就报错
const res = (body, status = 200, type = 'basic') => {
  const r = { ok: status >= 200 && status < 300, status, type, body, bodyUsed: false };
  const use = () => {
    if (r.bodyUsed) throw new TypeError('Response body is already used');
    r.bodyUsed = true;
  };
  r.consume = use;
  r.clone = () => {
    if (r.bodyUsed) throw new TypeError('Response body is already used');
    return res(body, status, type);
  };
  r.text = async () => { use(); return body; };
  return r;
};
const handlers = {};
const cache = new Map();
const net = new Map();
const posted = [];
let timers = [];
const added = [];
const deleted = [];
let cacheNames = [];
let claimed = false;
let skipped = false;

// JavaScriptCore 没有 URL，sw.js 只用它看是不是本站的请求
globalThis.URL = class {
  constructor(url) {
    this.origin = (/^https?:\/\/[^/]+/.exec(url) || [''])[0];
  }
};
globalThis.Request = class {
  constructor(url, init = {}) {
    this.url = url;
    this.cache = init.cache;
  }
};
globalThis.self = {
  location: { origin: ORIGIN },
  addEventListener: (type, fn) => { handlers[type] = fn; },
  skipWaiting: async () => { skipped = true; },
  clients: { claim: async () => { claimed = true; }, matchAll: async () => [{ postMessage: (m) => posted.push(m) }] },
};
globalThis.caches = {
  // 和真的一样：存的时候带着 ? 后面的参数；ignoreSearch 时返回最早存进去的那条
  match: async (req, { ignoreSearch = false } = {}) => {
    const url = pathOf(typeof req === 'string' ? req : req.url);
    const found = [...cache.keys()].find((k) => (ignoreSearch ? keyOf(k) === keyOf(url) : k === url));
    return found === undefined ? undefined : res(cache.get(found));
  },
  // 同一个网址再存一次：旧的删掉，新的排到最后
  open: async () => ({ put: async (req, r) => { r.consume(); const key = pathOf(req.url); cache.delete(key); cache.set(key, r.body); }, addAll: async (reqs) => { added.push(...reqs); } }),
  keys: async () => cacheNames,
  delete: async (name) => { deleted.push(name); return true; },
};
// 每个请求都挂着，测试里决定什么时候回、回什么（回的是最近发的那个）
globalThis.fetch = (req) => {
  const key = keyOf(typeof req === 'string' ? req : req.url);
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  if (!net.has(key)) net.set(key, []);
  net.get(key).push(settle);
  return promise;
};
globalThis.setTimeout = (fn, ms, ...args) => {
  timers.push(() => fn(...args));
  return timers.length;
};

const drain = () => {
  for (let i = 0; i < 20; i += 1) drainMicrotasks();
};
const answer = (key, body, status = 200, type = 'basic') => {
  net.get(key).pop().resolve(res(body, status, type));
  drain();
};
// 新的测试先清掉前面留下的缓存、请求、通知（sw.js 里按页面记的 fromCache 用不同的 clientId 隔开）
const reset = () => {
  // 前面没回的请求先回掉（503 不会进缓存），不然 sw.js 里「还在等的请求」一直不归零，「有新版本」那一步就测不到
  for (const list of net.values()) list.splice(0).forEach((p) => p.resolve(res('', 503)));
  drain();
  cache.clear();
  net.clear();
  posted.length = 0;
  timers = [];
};
const fail = (key) => {
  net.get(key).pop().reject(new TypeError('Failed to fetch'));
  drain();
};
// 时间到了：网还没回的，打开页面就不等了
const slowNetwork = () => {
  const due = timers;
  timers = [];
  due.forEach((f) => f());
  drain();
};

function request(path, { navigate = false, clientId = '', resultingClientId = '', method = 'GET' } = {}) {
  const e = {
    request: { url: `${ORIGIN}/${path}`, method, mode: navigate ? 'navigate' : 'no-cors' },
    clientId,
    resultingClientId,
    response: null,
    respondWith(p) { p.then((r) => { r.consume(); e.response = r; }, (err) => { e.error = err; }); },
    waitUntil() {},
  };
  handlers.fetch(e);
  drain();
  return e;
}

load('sw.js');

// ---------- 测试 ----------

test('网太慢：页面从缓存打开，它要的脚本也从缓存拿，是完整的一套旧版本', () => {
  cache.set('index.html', '旧页面');
  cache.set('js/app.js', '旧脚本');
  const page = request('index.html?today=2026-10-12', { navigate: true, resultingClientId: 'p1' });
  eq(page.response, null, '先等网');
  slowNetwork();
  eq(page.response && page.response.body, '旧页面');
  const js = request('js/app.js', { clientId: 'p1' });
  eq(js.response && js.response.body, '旧脚本', '不等网，也不会拿到新的');
  answer('index.html', '新页面');
  answer('js/app.js', '新脚本');
  eq([cache.get('index.html'), cache.get('js/app.js')], ['新页面', '新脚本'], '网晚到的新版照样存起来');
  eq(posted.includes('update-ready'), true, '告诉页面有新版本了');
});

test('网快：页面从网络打开，它要的脚本也等网络，不掺缓存里的旧文件', () => {
  cache.set('js/app.js', '旧脚本');
  const page = request('index.html', { navigate: true, resultingClientId: 'p2' });
  answer('index.html', '新页面');
  eq(page.response && page.response.body, '新页面');
  const js = request('js/app.js', { clientId: 'p2' });
  slowNetwork();
  eq(js.response, null, '脚本慢也接着等网络');
  answer('js/app.js', '新脚本');
  eq(js.response && js.response.body, '新脚本');
});

test('没网：页面和脚本都从缓存打开；网络页面里的请求失败了也用缓存', () => {
  cache.set('index.html', '旧页面');
  cache.set('js/app.js', '旧脚本');
  const page = request('index.html', { navigate: true, resultingClientId: 'p3' });
  fail('index.html');
  eq(page.response && page.response.body, '旧页面');
  const js = request('js/app.js', { clientId: 'p3' });
  eq(js.response && js.response.body, '旧脚本');
  const online = request('js/app.js', { clientId: 'p2' });
  fail('js/app.js');
  eq(online.response && online.response.body, '旧脚本');
});

const CURRENT = /const CACHE = '([^']+)'/.exec(readFile('sw.js'))[1];
const LISTED = /const FILES = \[([^\]]*)\]/.exec(readFile('sw.js'))[1].match(/'[^']+'/g).map((x) => x.slice(1, -1));

test('安装：清单里的文件都绕过浏览器缓存重新下载一遍存好，马上接管', () => {
  handlers.install({ waitUntil: () => {} });
  drain();
  eq([added.map((r) => r.url).join(), added.every((r) => r.cache === 'reload'), skipped], [LISTED.join(), true, true]);
});

test('换了版本：只删旧的缓存，接管已经打开的页面', () => {
  cacheNames = ['honey-pot-v1', CURRENT, 'pregnancy-desk-v3'];
  handlers.activate({ waitUntil: () => {} });
  drain();
  eq([deleted, claimed], [['honey-pot-v1', 'pregnancy-desk-v3'], true]);
});

test('第一次打开就没网，缓存里也没有：照实失败，不拿别的顶替', () => {
  cache.clear();
  const page = request('index.html', { navigate: true, resultingClientId: 'p4' });
  fail('index.html');
  eq([page.response, Boolean(page.error)], [null, true]);
});

test('别的网站的请求（比如 GitHub）不经过这里', () => {
  const e = {
    request: { url: 'https://api.github.com/repos/x/y', method: 'GET', mode: 'cors' },
    respondWith() { throw new Error('不该接管'); },
    waitUntil() {},
  };
  handlers.fetch(e);
});

test('服务器出错、找不到：和没网一样用缓存里的好版本，也不覆盖它', () => {
  reset();
  cache.set('js/app.js', '好的脚本');
  const missing = request('js/app.js', { clientId: 'q1' });
  answer('js/app.js', 'Not Found', 404);
  eq([missing.response && missing.response.body, cache.get('js/app.js')], ['好的脚本', '好的脚本'], '404 用缓存，不覆盖缓存');
  const broken = request('js/app.js', { clientId: 'q1' });
  answer('js/app.js', 'oops', 500);
  eq([broken.response && broken.response.body, cache.get('js/app.js')], ['好的脚本', '好的脚本'], '500 也一样');
});

test('服务器出错、缓存里也没有：把出错的回应原样交给页面', () => {
  reset();
  const missing = request('js/new.js', { clientId: 'q4' });
  answer('js/new.js', 'Not Found', 404);
  eq([missing.response && missing.response.status, cache.has('js/new.js')], [404, false]);
});

test('打开页面时服务器出错：不等 3 秒，马上用缓存打开，脚本也跟着用缓存', () => {
  reset();
  cache.set('index.html', '好的页面');
  cache.set('js/app.js', '好的脚本');
  const page = request('index.html', { navigate: true, resultingClientId: 'q5' });
  answer('index.html', 'Service Unavailable', 503);
  eq(page.response && page.response.body, '好的页面');
  const js = request('js/app.js', { clientId: 'q5' });
  eq(js.response && js.response.body, '好的脚本', '整套都是缓存里的');
});

test('打开页面时服务器出错、缓存里也没有：把出错的回应交给浏览器', () => {
  reset();
  const page = request('index.html', { navigate: true, resultingClientId: 'q6' });
  answer('index.html', 'Service Unavailable', 503);
  eq(page.response && page.response.status, 503);
});

test('带参数打开的页面去掉参数再存，离线时不会翻出以前带参数存的旧版', () => {
  reset();
  const old = request('index.html?today=2026-01-01', { navigate: true, resultingClientId: 'q7' });
  answer('index.html', '以前的页面');
  eq([old.response && old.response.body, cache.has('index.html?today=2026-01-01')], ['以前的页面', false], '存成不带参数的那一份');
  request('index.html', { navigate: true, resultingClientId: 'q8' });
  answer('index.html', '新页面');
  const offline = request('index.html?noidb', { navigate: true, resultingClientId: 'q9' });
  fail('index.html');
  eq(offline.response && offline.response.body, '新页面');
});

test('打开页面时遇到跳转：交给浏览器去跳，不存进缓存', () => {
  reset();
  const page = request('index.html', { navigate: true, resultingClientId: 'q2' });
  answer('index.html', '', 0, 'opaqueredirect');
  eq([page.response && page.response.type, cache.has('index.html')], ['opaqueredirect', false]);
});

test('不是 GET 的请求不接管', () => {
  reset();
  const e = request('api/whatever', { method: 'POST' });
  eq([e.response, net.size], [null, 0]);
});

test('网慢先用了缓存，网络回来的和缓存一样：不提示有新版本', () => {
  reset();
  cache.set('index.html', '同一个页面');
  const page = request('index.html', { navigate: true, resultingClientId: 'q3' });
  slowNetwork();
  eq(page.response && page.response.body, '同一个页面');
  answer('index.html', '同一个页面');
  eq(posted, [], '内容没变就不打扰');
});

print(`\nservice worker：${passed} 通过，${failures.length} 失败`);
if (failures.length) {
  print(failures.join('\n'));
  throw new Error('有测试没通过');
}
