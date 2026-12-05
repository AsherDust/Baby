(function () {
  'use strict';
  // 云同步：记录加密后存进自己的 GitHub 私有仓库。打开时拉最新的，改了以后防抖传上去。
  // 每次都是「拉 → 合并 → 推」：两台手机都在记也不会互相覆盖（合并规则见 core/merge.js，分文件见 core/sync.js）。
  // 本机只记仓库设置、Token 和由密码算出来的钥匙，不存密码；这些不进备份文件
  const { dates: D, model: M, storage: S, merge: Mg, sync: Sy, art: A, i18n: { t }, app } = globalThis.Baby;
  const {
    sheetDialog, settingsDialog, esc, ui, hhmm, dayTime, render, showDialog, dialogHead, closeDialog, formError, toast, oops,
  } = app;

  const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
  /** n 个随机字节写成十六进制：设备编号、标签页编号、同步的批次号 */
  const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
  const KEY = `${S.APP}:cloud:v2`;
  const API = 'https://api.github.com';
  const FOLDER = 'honey-pot';
  // 新建 Token 的页面可以用网址先填好：名字、有效期 1 年、Contents 读写（write 包括 read），只剩选仓库
  const TOKEN_URL = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
    name: '蜜罐云同步', description: '蜜罐 App 的云同步：读写存数据的那个仓库', expires_in: '366', contents: 'write',
  })}`;
  // 钥匙算得慢一点，猜密码就慢（每台手机设置时算一次，大约一秒）；测试里会改小
  const settings = { iter: 1000000, debounce: 4000, maxWait: 30000, poll: 3 * 60 * 1000, showAfter: 30 * 1000, timeout: 20000 };

  class CloudError extends Error {
    constructor(message, code) {
      super(message);
      this.code = code;
    }
  }

  // ---------- 本机记的设置 ----------

  // { repo: 'owner/name', branch, folder, token, salt, iter, key, gen 这份设置的编号,
  //   head 上次同步到的提交, files: { 文件名: { sha, hash } }, last 上次同步成功的时间,
  //   merged、pushed 上次从云端合进来了什么、传上去了什么（见 syncOnce） }
  function loadConfig() {
    try {
      const c = JSON.parse(localStorage.getItem(KEY));
      return c && c.repo && c.token && c.key && c.branch ? { files: {}, ...c } : null;
    } catch (e) {
      return null;
    }
  }

  let config = loadConfig();

  // 这台设备：随机编号 + 能改的名字，写进每次提交的说明，GitHub 上看得出是哪台传的。
  // iPhone 上 Safari 和主屏幕图标是分开的两份存储，各算一台
  const DEVICE_KEY = `${S.KEY}:device`;
  const DEVICE_NAME_MAX = 20;

  function guessName() {
    const ua = navigator.userAgent;
    const os = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad'
      : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? '安卓手机' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows 电脑' : '电脑';
    const browser = app.isWeChat() ? '微信' : /EdgA?\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
      : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
    return app.isStandalone() ? `${os} · 主屏幕` : browser ? `${os} · ${browser}` : os;
  }

  function saveDevice(d) {
    try {
      localStorage.setItem(DEVICE_KEY, JSON.stringify(d));
    } catch (e) {
      // 存不下就每次打开重新起一个编号，不影响同步
    }
  }

  function loadDevice() {
    try {
      const d = JSON.parse(localStorage.getItem(DEVICE_KEY));
      if (d && /^[0-9a-f]{6}$/.test(d.id)) return { id: d.id, name: String(d.name || '').trim().slice(0, DEVICE_NAME_MAX) || guessName() };
    } catch (e) {
      // 坏了就重新起一个
    }
    const d = { id: randomHex(3), name: guessName() };
    saveDevice(d);
    return d;
  }

  const device = loadDevice();

  function save(c) {
    try {
      localStorage.setItem(KEY, JSON.stringify(c));
    } catch (e) {
      // 存不下时下次打开重新全量比一遍，不影响数据
    }
  }

  const stored = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY));
    } catch (e) {
      return null;
    }
  };

  // 同步途中断开、改了设置，或者别的标签页断开、换了设置：旧的那份不能再写回去
  function keep(c) {
    if (config !== c) return;
    const now = stored();
    if (!now || now.gen !== c.gen) return reloadConfig();
    save(c);
  }

  /** 别的标签页改了云同步的设置：断开了跟着断开，换了设置用新的，同步到哪了也跟上 */
  function reloadConfig() {
    const fresh = loadConfig();
    if (!fresh) {
      if (!config) return;
      stopSync();
      render();
      return;
    }
    if (!config || fresh.gen !== config.gen) {
      stopSync();
      config = fresh;
      status.state = 'idle';
      render();
    } else {
      Object.assign(config, { head: fresh.head, files: fresh.files, last: fresh.last, merged: fresh.merged, pushed: fresh.pushed });
      paint();
    }
  }

  // ---------- GitHub ----------

  function explain(status, detail) {
    if (status === 401) return 'Token 不对或者过期了，到「设置 → 云同步」换一个';
    if (status === 429) return 'GitHub 那边请求太多了，过一会儿再试';
    if (status === 403) return 'Token 没有这个仓库的写入权限';
    if (status === 404) return '找不到这个仓库，检查一下仓库名，以及 Token 能不能访问它';
    if (status >= 500) return 'GitHub 暂时出了问题，过一会儿再试';
    return `GitHub 返回了错误（${status}${detail ? `：${detail}` : ''}）`;
  }

  // 正在进行的这次同步：断开时取消
  let current = null;

  /** 每个请求最多等 settings.timeout；断开时跟着取消 */
  async function gh(c, method, path, body) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), settings.timeout);
    const outer = current;
    const cancel = () => ctl.abort();
    if (outer) outer.signal.addEventListener('abort', cancel);
    try {
      let res;
      try {
        res = await fetch(`${API}/repos/${c.repo}${path}`, {
          method,
          cache: 'no-store',
          signal: ctl.signal,
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${c.token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (e) {
        if (outer && outer.signal.aborted) throw new CloudError('同步取消了', 'cancelled');
        if (ctl.signal.aborted) throw new CloudError('GitHub 太久没回应，过一会儿再试', 'timeout');
        throw new CloudError('连不上 GitHub，可能没联网', 'offline');
      }
      if (res.ok) return res.status === 204 ? null : await res.json();
      let detail = '';
      try {
        detail = (await res.json()).message || '';
      } catch (e) {
        // 没有说明就只报状态码
      }
      const rate = res.status === 429 || (res.status === 403 && /rate limit/i.test(detail));
      throw new CloudError(explain(rate ? 429 : res.status, detail), rate ? 'rate' : res.status);
    } finally {
      clearTimeout(timer);
      if (outer) outer.signal.removeEventListener('abort', cancel);
    }
  }

  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
  const inFolder = (c, name) => (c.folder ? `${c.folder}/${name}` : name);

  /** 分支现在的提交；空仓库是 null */
  async function headOf(c) {
    try {
      return (await gh(c, 'GET', `/git/ref/heads/${encPath(c.branch)}`)).object.sha;
    } catch (e) {
      if (e.code === 409) return null;
      // 'missing'：仓库、分支不在了，或者 Token 看不到这个仓库了（GitHub 对没权限的私有仓库也回 404），和 401、403 一样先停下自动同步
      if (e.code === 404) throw new CloudError(`找不到仓库 ${c.repo} 的「${c.branch}」分支，检查一下仓库名、分支和 Token`, 'missing');
      throw e;
    }
  }

  /** 文件夹里我们的文件：[{ name, sha }] */
  async function listOf(c, ref) {
    try {
      const items = await gh(c, 'GET', `/contents/${encPath(c.folder)}?ref=${encodeURIComponent(ref)}`);
      return Array.isArray(items) ? items.filter((f) => f.type === 'file' && Sy.isPart(f.name)) : [];
    } catch (e) {
      if (e.code === 404) return [];
      throw e;
    }
  }

  const blobText = async (c, sha) => text(fromB64((await gh(c, 'GET', `/git/blobs/${sha}`)).content));

  /** 一次提交多个文件；分支已经被别的手机推过了就返回 null */
  async function commit(c, parent, uploads, removes, message) {
    const base = await gh(c, 'GET', `/git/commits/${parent}`);
    const tree = await gh(c, 'POST', '/git/trees', {
      base_tree: base.tree.sha,
      tree: [
        ...uploads.map((u) => ({ path: inFolder(c, u.name), mode: '100644', type: 'blob', content: u.text })),
        ...removes.map((n) => ({ path: inFolder(c, n), mode: '100644', type: 'blob', sha: null })),
      ],
    });
    const made = await gh(c, 'POST', '/git/commits', { message, tree: tree.sha, parents: [parent] });
    try {
      await gh(c, 'PATCH', `/git/refs/heads/${encPath(c.branch)}`, { sha: made.sha, force: false });
    } catch (e) {
      // 只有「不是快进」才是被别的手机抢先推了；别的 422（比如分支受保护）照实报出来
      if (e.code === 422 && /fast.forward/i.test(e.message)) return null;
      throw e;
    }
    return made.sha;
  }

  /** 空仓库没法用上面的办法，第一个文件用 Contents 接口建，顺带建出第一个提交 */
  async function bootstrap(c, name, body, message) {
    try {
      const r = await gh(c, 'PUT', `/contents/${encPath(inFolder(c, name))}`, { message, content: toB64(bytes(body)), branch: c.branch });
      return r.commit.sha;
    } catch (e) {
      if (e.code === 422 || e.code === 409) return null;
      throw e;
    }
  }

  // ---------- 加密 ----------

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const bytes = (s) => encoder.encode(s);
  const text = (b) => decoder.decode(b);
  function toB64(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const fromB64 = (s) => Uint8Array.from(atob(String(s).replace(/\s/g, '')), (ch) => ch.charCodeAt(0));
  const canZip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  const pipe = async (b, stream) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(stream)).arrayBuffer());

  async function deriveKey(password, salt, iter) {
    const base = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 256));
  }
  const aesKey = (c) => crypto.subtle.importKey('raw', fromB64(c.key), 'AES-GCM', false, ['encrypt', 'decrypt']);

  // 信封的版本，写进附加认证数据：以后换了格式，旧版解不开新文件，停在拉取这一步，GitHub 又只接受快进，旧版就推不上去
  const ENVELOPE = 2;
  const aad = (name) => bytes(`${S.APP}:v${ENVELOPE}:${name}`);

  /** 明文 → 加密信封（JSON 文字）；文件名作附加认证数据，换个文件名就解不开 */
  async function seal(c, name, plain) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = canZip ? await pipe(bytes(plain), new CompressionStream('gzip')) : bytes(plain);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(name) }, await aesKey(c), body);
    return JSON.stringify({
      app: S.APP,
      v: ENVELOPE,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iter: c.iter, salt: c.salt },
      cipher: 'AES-GCM',
      iv: toB64(iv),
      zip: canZip ? 'gzip' : null,
      data: toB64(new Uint8Array(data)),
    });
  }

  const BROKEN = '云端的文件不是蜜罐存的，或者坏了';

  function envelopeOf(raw) {
    let env = null;
    try {
      env = JSON.parse(raw);
    } catch (e) {
      // 下面统一报
    }
    // 只看格式不看名字：改名以前传上去、内容一直没变的文件里还是旧名字；有没有被改过由 AES-GCM 校验
    if (!env || env.cipher !== 'AES-GCM' || !env.kdf || !env.iv || !env.data) throw new CloudError(BROKEN, 'format');
    return env;
  }

  /** 解开以后是不是一份 JSON 对象：坏了的话 JSON.parse 会抛英文的错，这里先看一眼，换成中文 */
  const readable = (plain) => {
    try {
      const raw = JSON.parse(plain);
      return Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw);
    } catch (e) {
      return false;
    }
  };
  const NEWER = '云端的数据是新版本的蜜罐存的，先把这台的蜜罐更新到最新（设置 → 刷新页面）再同步';

  /** 解开信封，返回明文 */
  async function unseal(c, name, raw) {
    const env = envelopeOf(raw);
    if (Number(env.v) > ENVELOPE) throw new CloudError(NEWER, 'newer');
    if (env.v !== ENVELOPE) throw new CloudError(BROKEN, 'format');
    if (env.kdf.salt !== c.salt || env.kdf.iter !== c.iter) throw new CloudError('云端的数据换过密码，到「设置 → 云同步」重新填一次密码', 'key');
    let body;
    try {
      body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(env.iv), additionalData: aad(name) }, await aesKey(c), fromB64(env.data)));
    } catch (e) {
      // 盐对得上，同样的密码算出来的钥匙一定一样：解不开是文件坏了、被改过或者挪了地方（连接时填错密码另外说，见 connect）
      throw new CloudError('解不开云端的数据，可能是文件坏了或者被改过', 'key');
    }
    if (env.zip === 'gzip') {
      if (!canZip) throw new CloudError('这个浏览器太旧了，打不开云端压缩过的数据', 'format');
      body = await pipe(body, new DecompressionStream('gzip'));
    }
    return text(body);
  }

  /** git 给文件内容算的编号，上传后不用再问 GitHub 就知道 */
  async function blobSha(body) {
    const b = bytes(body);
    const head = bytes(`blob ${b.length}\0`);
    const all = new Uint8Array(head.length + b.length);
    all.set(head);
    all.set(b, head.length);
    return hex(await crypto.subtle.digest('SHA-1', all));
  }

  // ---------- 同步 ----------

  // 合并云端的记录时会保存，别因为这次保存又排一次同步
  let applying = false;

  // 正在打字（包括中文输入法拼到一半）时先不重画，离开输入框再画
  function renderSoon() {
    const el = document.activeElement;
    const typing = el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'submit'].includes(el.type)));
    if (!typing) return render();
    el.addEventListener('blur', () => setTimeout(render, 0), { once: true });
  }

  function apply(remote, c) {
    if (config !== c) throw new CloudError('同步取消了', 'cancelled');
    applying = true;
    try {
      // 存不下就退回去：页面上显示的和存着的一样，下次同步再合一次
      if (!app.state) {
        if (!app.replaceState(Sy.forThisDevice(remote, ui.today))) throw new CloudError('手机存储满了，云端的记录没存上', 'storage');
        render();
        return { restored: true };
      }
      const r = Mg.merge(app.state, remote);
      if (JSON.stringify(r.state) === JSON.stringify(M.normalize(JSON.parse(JSON.stringify(app.state))))) return null;
      if (!app.replaceState(r.state, { merged: true })) throw new CloudError('手机存储满了，云端的新记录没存上', 'storage');
      renderSoon();
      return r;
    } finally {
      applying = false;
    }
  }

  /** 一次最多同时发 n 个请求，文件多的时候（更新后第一次同步、从云端恢复）别一下子发几十个；有一个出错，剩下的就不再发 */
  async function eachLimited(items, n, fn) {
    let next = 0;
    let failed = false;
    const worker = async () => {
      while (!failed && next < items.length) {
        const item = items[next];
        next += 1;
        try {
          await fn(item);
        } catch (e) {
          failed = true;
          throw e;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  }

  /**
   * 云端有新提交：只下载要下载的文件，合进来。不用下载的是云端没变（sha 和上次一样）、这台的这份也没改过的，
   * 两边一模一样，用这台拆出来的那份顶上；这台改过、还没传上去的那几份要下载，不然合并时会把这台的改动当成云端的样子。
   * 一个都没下载就不用合并。返回合并的结果（{ restored } 是从云端恢复），没合并、合完没变化是 null
   */
  async function pull(c, head) {
    const listing = await listOf(c, head);
    const local = app.state ? Sy.split(app.state) : {};
    const files = {};
    const texts = {};
    let fetched = 0;
    await eachLimited(listing, 6, async (f) => {
      const known = c.files[f.name];
      if (known && known.sha === f.sha && local[f.name] && known.hash === Sy.fingerprint(f.name, local[f.name])) {
        files[f.name] = known;
        texts[f.name] = local[f.name];
        return;
      }
      let plain;
      try {
        plain = await unseal(c, f.name, await blobText(c, f.sha));
      } catch (e) {
        throw new CloudError(`${f.name}：${e.message}`, e.code);
      }
      if (!readable(plain)) throw new CloudError(`${f.name}：${BROKEN}`, 'format');
      fetched += 1;
      texts[f.name] = plain;
      files[f.name] = { sha: f.sha, hash: Sy.fingerprint(f.name, plain) };
    });
    const format = texts[Sy.MAIN] ? Sy.formatOf(texts[Sy.MAIN]) : Sy.FORMAT;
    if (format > Sy.FORMAT) throw new CloudError(NEWER, 'newer');
    if (format < Sy.FORMAT) throw new CloudError(`${Sy.MAIN}：${BROKEN}`, 'format');
    let result = null;
    if (fetched) {
      const remote = Sy.join(texts);
      if (remote) result = apply(remote, c);
    }
    c.files = files;
    c.head = head;
    keep(c);
    return result;
  }

  const stamp = () => `蜜罐同步 · ${device.name}（${device.id}） · ${D.localISO(new Date())} ${hhmm(Date.now())}`;

  /** 把这台变了的文件传上去：返回 { upload, remove } 传了、删了哪些文件；分支被别的手机抢先推了返回 null */
  async function pushFiles(c, head) {
    const none = { upload: [], remove: [] };
    if (!app.state) return none;
    // 仓库被清空、重建过：上次记的文件都不算数了，全部重新传
    if (!head) c.files = {};
    const parts = Sy.split(app.state);
    const { upload, remove } = Sy.changes(parts, c.files);
    if (!upload.length && !remove.length) return none;
    const sealed = await Promise.all(upload.map(async (name) => ({ name, text: await seal(c, name, parts[name]) })));
    let parent = head;
    if (!parent) {
      const first = sealed.find((s) => s.name === Sy.MAIN) || sealed[0];
      parent = await bootstrap(c, first.name, first.text, stamp());
      if (!parent) return null;
      c.files[first.name] = { sha: await blobSha(first.text), hash: Sy.fingerprint(first.name, parts[first.name]) };
      c.head = parent;
      keep(c);
      sealed.splice(sealed.indexOf(first), 1);
      if (!sealed.length && !remove.length) return { upload, remove };
    }
    const made = await commit(c, parent, sealed, remove, stamp());
    if (!made) return null;
    for (const s of sealed) c.files[s.name] = { sha: await blobSha(s.text), hash: Sy.fingerprint(s.name, parts[s.name]) };
    for (const n of remove) delete c.files[n];
    c.head = made;
    keep(c);
    return { upload, remove };
  }

  // ---------- 这次同步变了什么 ----------

  // 设置里分开记着两样，设置面板上写一行，点「详情」打开 sheets.js 的面板：
  //   merged 上次从云端合进来了什么：{ at, restored, stats: [{ tag, unit, added, updated, dropped, kept }], kept, notes }
  //          （stats 和 notes 是 core/merge.js 给的），只在真合进来东西时换
  //   pushed 上次传上去了什么：{ at, upload: [文件名], remove: [文件名] }，只在真传了时换
  const newMerge = () => ({ at: 0, restored: false, stats: [], kept: 0, notes: [] });
  const pulledAny = (m) => Boolean(m && (m.restored || m.stats.some((s) => s.added || s.updated || s.dropped)));

  /** 合并一次就把变动加进这次同步的 merge（推输了重新拉、再合一次时累加） */
  function addMerge(merge, r) {
    if (r.restored) {
      merge.restored = true;
      return;
    }
    for (const s of r.stats) {
      const same = merge.stats.find((x) => x.tag === s.tag && x.unit === s.unit);
      if (same) ['added', 'updated', 'dropped', 'kept'].forEach((k) => { same[k] += s[k]; });
      else merge.stats.push({ ...s });
    }
    merge.kept += r.kept || 0;
    for (const n of r.notes) if (!merge.notes.some((x) => JSON.stringify(x) === JSON.stringify(n))) merge.notes.push(n);
  }

  /** 提示条上的一句：每样东西分开说，超过两样只说前两样「等 N 样」 */
  function mergedText(merge) {
    const rows = app.syncRows(merge);
    const head = rows.slice(0, 2).map(([what, n]) => `${what}${n.replace(/，/g, '、')}`).join('，');
    return `云端有新的记录：${head}${rows.length > 2 ? ` 等 ${rows.length} 样` : ''}`;
  }

  /** 合并完马上说一声（不等传上去）：变了什么、要说一声的；点「详情」看每一样 */
  function announce(merge) {
    const notes = merge.notes.map((n) => t(n)).join('；');
    if (merge.restored) toast('云端的记录拿下来了');
    else if (pulledAny(merge)) toast(`${mergedText(merge)}${notes ? `。${notes}` : ''}`, null, { label: '详情', action: 'cloud-report' });
    else if (notes) toast(notes);
  }

  /**
   * 问 GitHub 分支现在在哪个提交 → 跟上次的不一样就拉、合并、马上提示 → 推这台的改动。
   * 推的时候被别的手机抢先了，回到第一步再来，最多四次。返回这次的 { merge, push }
   */
  async function syncOnce(c) {
    const merge = newMerge();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const head = await headOf(c);
      if (head && head !== c.head) {
        const r = await pull(c, head);
        if (r) {
          addMerge(merge, r);
          // 拉了但什么都没合进来、也没要说一声的：不记，设置里还写上一次真合进来的
          if (pulledAny(merge) || merge.notes.length || merge.kept) c.merged = { ...JSON.parse(JSON.stringify(merge)), at: Date.now() };
          keep(c);
          announce(merge);
        }
      }
      const push = await pushFiles(c, head);
      if (push) {
        c.last = Date.now();
        if (push.upload.length || push.remove.length) c.pushed = { at: c.last, ...push };
        keep(c);
        return { merge, push };
      }
    }
    throw new CloudError('两台手机同时在传，过一会儿再试', 'busy');
  }

  // ---------- 什么时候同步 ----------

  const status = { state: config ? 'idle' : 'off', message: '' };
  let busy = null;
  let again = false;
  let timer = 0;
  let firstDirty = 0;
  let lastTry = 0;
  const shown = new Set();
  // Token 失效、没有权限：先不自动同步，等手动同步或者改了设置；GitHub 嫌请求太多：歇一会儿
  let paused = false;
  let pausedUntil = 0;
  const QUIET = ['offline', 'timeout'];

  function setStatus(state, message = '') {
    status.state = state;
    status.message = message;
    paint();
  }

  // 同一台设备的几个标签页别同时同步：同步时在存储里占个位，别的标签页看到了就过一会儿再来
  const TURN = `${KEY}:turn`;
  const TAB = randomHex(4);
  const TURN_MS = 30 * 1000;

  function takeTurn() {
    try {
      const held = JSON.parse(localStorage.getItem(TURN));
      if (held && held.tab !== TAB && held.until > Date.now()) return false;
      localStorage.setItem(TURN, JSON.stringify({ tab: TAB, until: Date.now() + TURN_MS }));
    } catch (e) {
      // 存储用不了就不排队，GitHub 那边只接受快进，同时推也不会丢
    }
    return true;
  }

  function giveTurn() {
    try {
      const held = JSON.parse(localStorage.getItem(TURN));
      if (held && held.tab === TAB) localStorage.removeItem(TURN);
    } catch (e) {
      // 没占上就不用还
    }
  }

  /** 别的标签页可能已经把同步往前推了：开始前读一遍进度；设置被换掉了就不同步 */
  function refresh(c) {
    const now = stored();
    if (!now || now.gen !== c.gen) throw new CloudError('云同步的设置在别的标签页里改过了', 'cancelled');
    Object.assign(c, { head: now.head, files: now.files || {}, last: now.last, merged: now.merged, pushed: now.pushed });
  }

  /** 立刻同步；正在同步时等这次结束再来一次。同一台设备的几个标签页轮流来。返回 { ok, result, error, waiting } */
  function syncNow(reason = 'manual') {
    // 日常记录没读全的时候不同步，免得拿缺了月份的记录去合并
    if (!config || S.isBroken() || S.isPartial(app.state)) return Promise.resolve({ ok: false, error: null });
    if (reason !== 'manual' && (paused || Date.now() < pausedUntil)) return Promise.resolve({ ok: false, error: null });
    if (busy) {
      again = true;
      return busy;
    }
    if (!takeTurn()) {
      clearTimeout(timer);
      timer = setTimeout(() => syncNow('again'), 3000);
      return Promise.resolve({ ok: false, error: null, waiting: true });
    }
    clearTimeout(timer);
    timer = 0;
    firstDirty = 0;
    lastTry = Date.now();
    const c = config;
    const ctl = new AbortController();
    current = ctl;
    setStatus('syncing');
    // 合并完的提示在 syncOnce 里马上就出，不等传上去
    busy = new Promise((resolve) => {
      refresh(c);
      resolve(syncOnce(c));
    }).then((result) => {
      if (config !== c) return { ok: false, error: null };
      paused = false;
      pausedUntil = 0;
      setStatus('idle');
      return { ok: true, result };
    }, (error) => {
      if (error.code === 'cancelled' || config !== c) return { ok: false, error: null };
      // 'newer'：云端是新版本存的，这台更新之前一直这样；'format'：云端的文件坏了，或者这个浏览器打不开。别每几分钟试一次
      if ([401, 403, 'missing', 'newer', 'format'].includes(error.code)) paused = true;
      if (error.code === 'rate') pausedUntil = Date.now() + 10 * 60 * 1000;
      setStatus(error.code === 'offline' ? 'offline' : 'error', error.message);
      if (reason !== 'manual' && !QUIET.includes(error.code) && !shown.has(error.message)) {
        shown.add(error.message);
        oops(`云同步：${error.message}`);
      }
      return { ok: false, error };
    }).finally(() => {
      busy = null;
      giveTurn();
      if (current === ctl) current = null;
      const next = again && config;
      again = false;
      if (next) timer = setTimeout(() => syncNow('again'), 500);
    });
    return busy;
  }

  /** 每次保存后：等一会儿没有新的改动再传，一直在改也最多等 maxWait */
  function changed() {
    if (!config || applying) return;
    const now = Date.now();
    if (!firstDirty) firstDirty = now;
    clearTimeout(timer);
    timer = setTimeout(() => syncNow('change'), Math.max(0, Math.min(settings.debounce, firstDirty + settings.maxWait - now)));
    // 暂停自动同步的时候，别把出错的原因盖掉
    if (status.state !== 'syncing' && !paused && Date.now() >= pausedUntil) setStatus('pending');
  }

  document.addEventListener('visibilitychange', () => {
    if (!config) return;
    if (document.hidden) {
      if (timer) syncNow('hide');
    } else if (Date.now() - lastTry > settings.showAfter) {
      syncNow('show');
    }
  });
  window.addEventListener('online', () => syncNow('online'));
  setInterval(() => {
    if (!document.hidden) syncNow('poll');
  }, settings.poll);
  // 页面加载完再拉，先让人看到这台手机上的记录
  window.addEventListener('load', () => app.whenReady.then(() => setTimeout(() => syncNow('open'), 0)));

  // ---------- 连接、断开 ----------

  function readForm(form) {
    const f = Object.fromEntries(new FormData(form));
    let repo = String(f.repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { error: '仓库填「用户名/仓库名」，例如 AsherDust/BabySync' };
    const folder = String(f.folder ?? FOLDER).trim().replace(/^\/+|\/+$/g, '');
    if (folder && !/^[\w.\- /]+$/.test(folder)) return { error: '文件夹名只用字母、数字、横线和斜线' };
    const same = Boolean(config && config.repo === repo && config.folder === folder);
    const token = String(f.token || '').trim() || (config && config.repo === repo ? config.token : '');
    if (!token) return { error: '填一下 GitHub Token' };
    const password = String(f.password || '');
    if (!password && !same) return { error: '设一个加密密码' };
    // 手机键盘常会自己补个空格，结尾的空格又看不见，两台手机很容易输得不一样
    if (/\s/.test(password)) return { error: '密码里不能有空格' };
    if (password !== String(f.confirm || '')) return { error: '两次输的密码不一样' };
    return { repo, folder, branch: String(f.branch || '').trim(), token, password, same };
  }

  /** 检查仓库和 Token；云端已经有数据时用它的盐算钥匙、试着解开，密码不对在这里就报出来 */
  async function connect(f) {
    if (!window.crypto || !crypto.subtle) throw new CloudError('云同步要在 https 的网址下用', 'insecure');
    // gen：这一份设置的编号，别的标签页换了设置时认得出来
    const gen = randomHex(6);
    const c = { repo: f.repo, folder: f.folder, branch: f.branch, token: f.token, gen, iter: settings.iter, salt: null, key: null, head: null, files: {}, last: 0 };
    const info = await gh(c, 'GET', '');
    if (info.private !== true) throw new CloudError('这个仓库是公开的，谁都能下载云端的文件。到 GitHub 把它改成 Private 再连', 'public');
    if (!info.permissions || !info.permissions.push) throw new CloudError('这个 Token 只能读、不能写：创建时「Contents」要选「Read and write」', 'perm');
    c.branch = c.branch || info.default_branch || 'main';
    const head = await headOf(c);
    const main = head ? (await listOf(c, head)).find((x) => x.name === Sy.MAIN) : null;
    const raw = main ? await blobText(c, main.sha) : null;
    const env = raw ? envelopeOf(raw) : null;
    if (env && Number(env.v) > ENVELOPE) throw new CloudError(NEWER, 'newer');
    // 云端文件里的参数先看看合不合理：迭代次数太大会把手机卡住
    if (env && !(Number.isInteger(env.kdf.iter) && env.kdf.iter >= Math.min(100000, settings.iter) && env.kdf.iter <= 10000000
      && fromB64(env.kdf.salt).length === 16)) throw new CloudError(BROKEN, 'format');
    if (!f.password && f.same && (!env || (env.kdf.salt === config.salt && env.kdf.iter === config.iter))) {
      const sameBranch = config.branch === c.branch;
      return {
        ...c, salt: config.salt, iter: config.iter, key: config.key, head: sameBranch ? config.head : null, files: sameBranch ? config.files : {}, merged: config.merged, pushed: config.pushed,
      };
    }
    if (!f.password) throw new CloudError('云端的数据换过密码，填一下现在的密码', 'key');
    c.salt = env ? env.kdf.salt : toB64(crypto.getRandomValues(new Uint8Array(16)));
    c.iter = env ? env.kdf.iter : settings.iter;
    c.key = toB64(await deriveKey(f.password, fromB64(c.salt), c.iter));
    if (raw) {
      try {
        await unseal(c, Sy.MAIN, raw);
      } catch (e) {
        // 钥匙是用云端的盐和刚填的密码算的：这时解不开就是密码填错了
        throw e.code === 'key' ? new CloudError('密码不对，解不开云端的数据', 'key') : e;
      }
    }
    return c;
  }

  /** 这个标签页停止同步（不动存储）：取消进行中的，清掉排着的 */
  function stopSync() {
    if (current) current.abort();
    current = null;
    config = null;
    clearTimeout(timer);
    timer = 0;
    firstDirty = 0;
    paused = false;
    pausedUntil = 0;
    setStatus('off');
  }

  function disconnect() {
    stopSync();
    try {
      localStorage.removeItem(KEY);
    } catch (e) {
      // 存储被禁用时本来也没存上
    }
  }

  // ---------- 界面 ----------

  function lastText() {
    if (!config || !config.last) return '';
    return dayTime(config.last, ui.today);
  }

  function statusText() {
    switch (status.state) {
      case 'syncing': return '正在同步…';
      case 'pending': return '有改动，马上传上去';
      case 'offline': return '没联网，联网后自动同步';
      case 'error': return `同步出错：${status.message}`;
      case 'idle': return config && config.last ? `已同步 · ${lastText()}` : '还没同步过';
      default: return '';
    }
  }

  function paint() {
    const badge = document.querySelector('.cloud-badge');
    if (badge) {
      badge.className = `icon-btn cloud-badge cloud-${status.state}`;
      badge.title = `云同步：${statusText()}`;
      badge.setAttribute('aria-label', badge.title);
    }
    const line = document.querySelector('.cloud-state');
    if (line) {
      line.textContent = settingsStatusText();
      line.className = stateClass();
    }
  }

  /** 页头设置按钮旁边的小云朵，点了打开设置 */
  function viewCloudBadge() {
    if (!config) return '';
    const label = `云同步：${statusText()}`;
    return `<button type="button" class="icon-btn cloud-badge cloud-${status.state}" data-action="open-settings" aria-label="${esc(label)}" title="${esc(label)}">${A.icon.cloud}</button>`;
  }

  /** 设置里写的状态：人已经在这了，报错只说出了什么事，不再写「到设置 → 云同步」「设置 → 刷新页面」怎么去 */
  const settingsStatusText = () => statusText().replace('到「设置 → 云同步」', '').replace('（设置 → 刷新页面）', '');

  /** 设置里状态那一行的样式：前面的小圆点跟页头小云朵一个颜色，还没同步过是灰的，出错整行变红 */
  const stateClass = () => `cloud-state cloud-dot-${status.state === 'idle' && !(config && config.last) ? 'never' : status.state}${status.state === 'error' ? ' cloud-state-error' : ''}`;

  /** 设置里两行摘要：上次合进来了什么、上次传上去了什么，各写各的时间，最多说两样；全部的在「详情」里 */
  function reportLine() {
    const m = config && config.merged;
    const p = config && config.pushed;
    const few = (list) => `${list.slice(0, 2).join('，')}${list.length > 2 ? ` 等 ${list.length} 样` : ''}`;
    const lines = [];
    if (m && m.restored) lines.push(`上次合进来（${dayTime(m.at, ui.today)}）：云端的整份记录。`);
    else if (m) {
      const rows = app.syncRows(m).map(([w, n]) => `${w}${n.replace(/，/g, '、')}`);
      // 要说一声的、留了这台的：只说有几条，内容在「详情」里
      const extra = [m.kept ? `${m.kept} 条保留本机` : '', m.notes.length ? `${m.notes.length} 条提醒` : ''].filter(Boolean).join('，');
      const what = rows.length ? `${few(rows)}${extra ? `；另有 ${extra}` : ''}` : extra ? `记录没有变，有 ${extra}` : '';
      if (what) lines.push(`上次合进来（${dayTime(m.at, ui.today)}）：${what}。`);
    }
    const files = p ? app.pushedText(p) : [];
    if (files.length) lines.push(`上次传上去（${dayTime(p.at, ui.today)}）：${few(files)}。`);
    if (!lines.length) return '';
    return `<p class="hint cloud-report">${lines.map(esc).join('<br>')}<button type="button" class="link" data-action="cloud-report">详情</button></p>`;
  }

  /** 设置里的「云同步」一块：连上以后只写状态、仓库，原理和这台设备的名字在「修改设置」里 */
  function viewCloudSettings() {
    if (!config) {
      return `
        <section class="settings-data settings-cloud">
          <h3>云同步</h3>
          <p class="hint">多台手机一起记、换手机不丢。记录加密后存进你自己的 GitHub 私有仓库。</p>
          <div class="btn-row">
            <button type="button" class="btn btn-ghost btn-sm" data-action="cloud-setup">${A.icon.cloud}设置云同步</button>
          </div>
        </section>`;
    }
    const where = `${esc(config.repo)}${config.folder && config.folder !== FOLDER ? ` / ${esc(config.folder)}` : ''}`;
    return `
      <section class="settings-data settings-cloud">
        <h3>云同步</h3>
        <p class="${stateClass()}" aria-live="polite">${esc(settingsStatusText())}</p>
        <p class="hint cloud-repo">GitHub 仓库 ${where} · 加密存储</p>
        ${reportLine()}
        <div class="btn-row">
          <button type="button" class="btn btn-ghost btn-sm" data-action="cloud-sync">立即同步</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="cloud-setup">修改设置</button>
          <button type="button" class="btn btn-quiet btn-sm" data-action="cloud-off">断开云同步</button>
        </div>
      </section>`;
  }

  function openCloudSheet() {
    const c = config;
    sheetDialog.innerHTML = `
      <form class="dialog-body cloud-sheet" data-form="cloud-setup" novalidate>
        ${dialogHead('云同步', '存进自己的 GitHub 私有仓库，加密以后才上传')}
        <label class="field">
          <span>仓库 <small>用户名/仓库名</small></span>
          <input name="repo" placeholder="AsherDust/BabySync" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(c ? c.repo : '')}">
        </label>
        <div class="field-row">
          <label class="field">
            <span>文件夹 <small>不用改</small></span>
            <input name="folder" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(c ? c.folder : FOLDER)}">
          </label>
          <label class="field">
            <span>分支 <small>空着用默认的</small></span>
            <input name="branch" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(c ? c.branch : '')}">
          </label>
        </div>
        <label class="field">
          <span>这台设备叫 <small>提交到 GitHub 时写上，编号 ${device.id}</small></span>
          <input name="device" maxlength="${DEVICE_NAME_MAX}" autocomplete="off" value="${esc(device.name)}" placeholder="${esc(guessName())}">
        </label>
        <label class="field">
          <span>GitHub Token</span>
          <input name="token" type="password" autocomplete="off" spellcheck="false" placeholder="${c ? '已经存了，不换就空着' : 'github_pat_…'}">
        </label>
        <details class="cloud-help">
          <summary>怎么创建 Token</summary>
          <ol>
            <li>点 <a href="${TOKEN_URL}" target="_blank" rel="noopener">这里打开 GitHub 新建 Token 的页面</a>，名字、有效期（1 年）和权限都已经填好了</li>
            <li>Repository access 选「Only select repositories」，再选存数据的那个仓库</li>
            <li>看一眼下面的 Permissions：应该有一项「Contents」是「Read and write」。没有的话点「Add permissions」，选「Contents」，再改成「Read and write」</li>
            <li>点「Generate token」，复制（只显示这一次），粘贴到上面。到期以后这里会提示换新的</li>
          </ol>
        </details>
        <div class="field-row">
          <label class="field">
            <span>加密密码</span>
            <input name="password" type="password" autocomplete="new-password" placeholder="${c ? '不改就空着' : '自己记得住的'}">
          </label>
          <label class="field">
            <span>再输一遍</span>
            <input name="confirm" type="password" autocomplete="new-password">
          </label>
        </div>
        <p class="hint">每台手机填同一个密码；忘了就打不开云端的数据，手机上的记录不受影响。</p>
        <details class="cloud-help">
          <summary>关于加密</summary>
          <ul>
            <li>上传前先用这个密码加密，GitHub 上看到的只是乱码</li>
            <li>什么字都可以（不能有空格），越长越难猜</li>
            <li>这台手机只记下由密码算出来的钥匙，不存密码本身</li>
            <li>Token 要保管好，别发给别人</li>
          </ul>
        </details>
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
          <button class="btn">连接并同步</button>
        </div>
      </form>`;
    showDialog(sheetDialog);
  }

  const cloudForms = {
    async 'cloud-setup'(form) {
      const f = readForm(form);
      if (f.error) return formError(form, f.error);
      formError(form, '');
      device.name = String(form.elements.device.value || '').trim().slice(0, DEVICE_NAME_MAX) || guessName();
      saveDevice(device);
      const button = form.querySelector('button:not([type="button"])');
      button.disabled = true;
      button.textContent = '连接中…';
      let c;
      try {
        c = await connect(f);
      } catch (e) {
        button.disabled = false;
        button.textContent = '连接并同步';
        return formError(form, e.message.replace('到「设置 → 云同步」', ''));
      }
      if (current) current.abort();
      config = c;
      save(c);
      paused = false;
      pausedUntil = 0;
      status.state = 'idle';
      closeDialog(sheetDialog);
      render();
      const r = await syncNow('manual');
      if (r.ok && !pulledAny(r.result && r.result.merge)) {
        toast(app.state ? '云同步连好了，记录已经传上去' : '云同步连好了，云端还没有记录，先填好预产期');
      } else if (!r.ok && r.error) {
        oops(`云同步：${r.error.message}`);
      }
    },
  };

  const cloudActions = {
    'cloud-setup'() {
      if (settingsDialog.open) closeDialog(settingsDialog);
      openCloudSheet();
    },

    async 'cloud-sync'(el) {
      el.disabled = true;
      const r = await syncNow('manual');
      el.disabled = false;
      if (r.ok && !pulledAny(r.result && r.result.merge)) toast('同步好了');
      else if (r.waiting) toast('另一个标签页正在同步，等一下就好');
      else if (!r.ok && r.error) oops(`云同步：${r.error.message}`);
    },

    'cloud-report'() {
      if (!config) return;
      if (settingsDialog.open) closeDialog(settingsDialog);
      app.openSyncSheet({ merged: config.merged, pushed: config.pushed });
    },

    'cloud-off'() {
      if (!window.confirm('断开以后这台手机不再同步，云端的数据不会删。确定断开吗？')) return;
      disconnect();
      if (settingsDialog.open) closeDialog(settingsDialog);
      render();
      toast('云同步断开了');
    },
  };

  Object.assign(app, {
    cloudForms,
    cloudActions,
    viewCloudBadge,
    viewCloudSettings,
    cloudOn: () => Boolean(config),
    // 最近一个星期同步成功过：首页就不用催着导出备份了
    cloudSynced: () => Boolean(config && config.last && Date.now() - config.last < 7 * 24 * 3600 * 1000 && status.state !== 'error'),
    cloudChanged: changed,
    cloudOff: disconnect,
    cloudReload: reloadConfig,
    cloud: { KEY, settings, status, syncNow, config: () => config, device },
  });
})();
