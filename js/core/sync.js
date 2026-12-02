(function () {
  'use strict';
  // 云同步和备份里不碰网络的部分：一份记录拆成几个文件、从文件拼回来、哪些文件要重新传、打包成 zip。
  // 文件分三种（月份一律按北京时间算，见 dates.js 的 monthOf）：
  //   main.json               档案、产检、待产包、用药、B 超、宫缩、骨盆、吃的、收藏的故事，宝宝的档案（出生、生长、疫苗……）
  //   records-YYYY-MM.json    那个月的流水：宝宝的日常记录、心情、血压、血糖、体重、数胎动，只写有的
  //   changes-YYYY-MM.json    那个月的「改过的时间」「删过的标记」：mummy 是妈妈这边的，baby 是宝宝那份里的
  // 平常一次只改当月的一两个小文件。备份是同样的 main.json 和 records，不加密，不带 changes，另加一个 device.json
  const Baby = globalThis.Baby || (globalThis.Baby = {});
  const D = Baby.dates;

  /** main.json 里写着的格式版本；比这个大的是以后的版本存的，这一版不认 */
  const FORMAT = 2;
  const MAIN = 'main.json';
  const DEVICE = 'device.json';
  const RECORDS = /^records-(\d{4}-\d{2})\.json$/;
  const CHANGES = /^changes-(\d{4}-\d{2})\.json$/;
  const isPart = (name) => name === MAIN || RECORDS.test(name) || CHANGES.test(name);
  const monthOfFile = (name) => ((RECORDS.exec(name) || CHANGES.exec(name) || [])[1] || null);

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const byStart = (x) => D.monthOf(x.start);
  const byDate = (x) => x.date.slice(0, 7);
  // 按月放进 records 的几样：文件里的键、记录里放在哪、每条算哪个月、同一个月里按什么排（同样的记录每台手机拆出来的字一模一样）
  const DAILY = [
    { key: 'baby_logs', baby: true, field: 'logs', month: byStart, order: (x) => [x.start, x.id] },
    { key: 'journal', field: 'journal', month: byDate, order: (x) => [x.date, x.id] },
    { key: 'bp', field: 'bp', month: byDate, order: (x) => [x.date, x.id] },
    { key: 'glucose', field: 'glucose', month: byDate, order: (x) => [x.date, x.slot] },
    { key: 'weights', field: 'weights', month: byDate, order: (x) => [x.date, ''] },
    { key: 'kicks', field: 'kicks', month: byStart, order: (x) => [x.start, x.id] },
  ];
  const sorter = (kind) => (a, b) => {
    const [a1, a2] = kind.order(a);
    const [b1, b2] = kind.order(b);
    return cmp(a1, b1) || cmp(a2, b2);
  };
  const holderOf = (s, kind) => (kind.baby ? s.baby : s);
  // changes 文件里的两边：妈妈这边是顶层的 edits、removed，宝宝那边是 baby 里的
  const SIDES = [['mummy', (s) => s], ['baby', (s) => s.baby]];
  const isMap = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
  const sortedMap = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

  /**
   * 明文的指纹（cyrb53，53 位），用来判断这个文件要不要重新传。不用 util.hash（32 位）：整个文件更容易撞，
   * 撞了就漏传；而且每台手机都存着上次传过的指纹，换算法会让所有文件重新传一遍
   */
  function hash(text) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  /**
   * 判断要不要重新传用的指纹，只看内容：
   * - 字段的顺序、空着的字段不算（刚记下的和读出来整理过的，字不一样内容一样）
   * - main.json 里每台设备自己的东西不算（哪些是共用的见 core/merge.js）
   * - main.json 里内置的产检、待产包带不带说明文字不算（新旧版本写法不一样）
   * 不然拉完云端以后总觉得「变了」，又传一次
   */
  function fingerprint(name, text) {
    const raw = JSON.parse(text);
    return hash(JSON.stringify(Baby.merge.canon(name === MAIN ? Baby.merge.shareable(Baby.model.slim(raw)) : raw)));
  }

  /** main.json 是哪一版的格式：这一版的写着 2，以前的什么都没写 */
  function formatOf(text) {
    const raw = JSON.parse(text);
    return raw && Number.isInteger(raw.format) ? raw.format : 1;
  }

  /** 新手机从云端恢复：每台设备自己的东西用这台的初始值（和新建记录时一样），只带共用的那几项（以前传上去的文件里可能还有别的） */
  function forThisDevice(remote, today) {
    return Baby.model.normalize(Baby.merge.withDevice(remote, Baby.model.createState(remote.profile, today)));
  }

  /**
   * 拆成 { 文件名: 明文 }。只传要同步的（哪些要同步见 core/merge.js 的 SCHEMA）；
   * 拉下来时缺的每台设备自己的东西由校验补成默认值，合并时本来就留本机的
   */
  function split(state) {
    const main = Baby.merge.shareable(Baby.model.slim(state));
    const records = {};
    for (const kind of DAILY) {
      const from = holderOf(state, kind);
      if (!from) continue;
      for (const x of from[kind.field]) {
        const file = records[kind.month(x)] || (records[kind.month(x)] = {});
        (file[kind.key] || (file[kind.key] = [])).push(x);
      }
      delete holderOf(main, kind)[kind.field];
    }
    const changes = {};
    for (const [side, of] of SIDES) {
      const from = of(state);
      if (!from) continue;
      const mark = (month, set, k, v) => {
        const file = changes[month] || (changes[month] = {});
        const part = file[side] || (file[side] = { edits: {}, removed: {} });
        part[set][k] = v;
      };
      for (const [k, v] of Object.entries(from.edits)) mark(D.monthOf(v), 'edits', k, v);
      for (const [k, v] of Object.entries(from.removed)) mark(Baby.merge.removedMonth(v), 'removed', k, v);
      delete of(main).edits;
      delete of(main).removed;
    }
    const parts = { [MAIN]: JSON.stringify({ app: Baby.storage.APP, format: FORMAT, ...main }) };
    for (const m of Object.keys(records).sort()) {
      const file = {};
      for (const kind of DAILY) if (records[m][kind.key]) file[kind.key] = records[m][kind.key].sort(sorter(kind));
      parts[`records-${m}.json`] = JSON.stringify(file);
    }
    for (const m of Object.keys(changes).sort()) {
      const file = {};
      for (const [side] of SIDES) {
        const part = changes[m][side];
        if (part) file[side] = { edits: sortedMap(part.edits), removed: sortedMap(part.removed) };
      }
      parts[`changes-${m}.json`] = JSON.stringify(file);
    }
    return parts;
  }

  /**
   * 拼回一份记录（校验过的）；没有 main.json 就是 null。
   * 以前的 main.json 是整份记录写在一起的，里面的流水、改过的时间、删过的标记照样读进来（换新格式后第一次同步用一次）
   */
  function join(parts) {
    if (!parts[MAIN]) return null;
    const raw = JSON.parse(parts[MAIN]);
    if (!isMap(raw)) return null;
    for (const kind of DAILY) {
      const into = holderOf(raw, kind);
      if (isMap(into) && !Array.isArray(into[kind.field])) into[kind.field] = [];
    }
    for (const [, of] of SIDES) {
      const into = of(raw);
      if (!isMap(into)) continue;
      if (!isMap(into.edits)) into.edits = {};
      if (!isMap(into.removed)) into.removed = {};
    }
    for (const name of Object.keys(parts).sort()) {
      if (RECORDS.test(name)) {
        const file = JSON.parse(parts[name]);
        for (const kind of DAILY) {
          const into = holderOf(raw, kind);
          if (isMap(into) && Array.isArray(file[kind.key])) into[kind.field].push(...file[kind.key]);
        }
      } else if (CHANGES.test(name)) {
        const file = JSON.parse(parts[name]);
        for (const [side, of] of SIDES) {
          const into = of(raw);
          const part = file[side];
          if (!isMap(into) || !isMap(part)) continue;
          if (isMap(part.edits)) for (const [k, v] of Object.entries(part.edits)) if (!(into.edits[k] >= v)) into.edits[k] = v;
          if (isMap(part.removed)) Object.assign(into.removed, part.removed);
        }
      }
    }
    return Baby.model.normalize(raw);
  }

  /**
   * 和上次同步时的比（files：{ 文件名: { sha, hash } }）：
   * upload 新的、变了的；remove 云端还有、这边已经没有的（比如某个月的记录全删了、半年前那个月的改动标记过期了）
   */
  function changes(parts, files) {
    const upload = Object.keys(parts).filter((n) => !files[n] || files[n].hash !== fingerprint(n, parts[n]));
    const remove = Object.keys(files).filter((n) => isPart(n) && !parts[n]);
    return { upload, remove };
  }

  // ---------- 备份（zip） ----------

  // 文字和字节自己换：fflate 的 strFromU8 在 JavaScriptCore 里会把 emoji 弄坏；跑单元测试的 JavaScriptCore 也没有 TextEncoder
  const toBytes = (text) => {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
    const bin = unescape(encodeURIComponent(text));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  };
  const fromBytes = (bytes) => {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return decodeURIComponent(escape(bin));
  };

  /** 这台设备自己的设置（SCHEMA 里标着 device 的），放进备份的 device.json，换手机导入后照旧 */
  function deviceOnly(state) {
    const walk = (v, schema) => {
      const out = {};
      for (const [k, policy] of Object.entries(schema)) {
        if (policy === 'device') {
          if (v[k] !== undefined) out[k] = v[k];
        } else if (isMap(policy) && isMap(v[k])) {
          const sub = walk(v[k], policy);
          if (Object.keys(sub).length) out[k] = sub;
        }
      }
      return out;
    };
    return walk(state, Baby.merge.SCHEMA);
  }

  /** 备份里的文件：{ 文件名: 明文 }，和云端的 main.json、records 一样，加上 device.json */
  function backupFiles(state, now) {
    const out = {};
    for (const [name, text] of Object.entries(split(state))) if (!CHANGES.test(name)) out[name] = text;
    out[DEVICE] = JSON.stringify({ app: Baby.storage.APP, format: FORMAT, exportedAt: now.toISOString(), ...deviceOnly(state) });
    return out;
  }

  /** 打包成 zip（Uint8Array） */
  function packBackup(state, now) {
    const files = backupFiles(state, now);
    const entries = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, [toBytes(text), { mtime: now }]]));
    return globalThis.fflate.zipSync(entries, { level: 6 });
  }

  /**
   * 读备份 zip（Uint8Array）拼回一份记录。改过的时间、删过的标记从空的开始。
   * 打不开时抛出的 Error，message 是词典里的键（界面用 Baby.i18n.t 变成文字）
   */
  function readBackup(bytes) {
    let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0x09)) i += 1;
    if (bytes[i] === 0x7b) throw new Error('backup.oldJson');
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('backup.invalid');
    const files = {};
    try {
      // 压缩软件可能套了一层文件夹，macOS 还会多放一个 __MACOSX：只看文件名
      const wanted = (path) => !/(^|\/)__MACOSX\//.test(path) && /(^|\/)(main|device|records-\d{4}-\d{2})\.json$/.test(path);
      const entries = globalThis.fflate.unzipSync(bytes, { filter: (f) => wanted(f.name) });
      for (const [path, data] of Object.entries(entries)) {
        const name = path.split('/').pop();
        if (!(name in files)) files[name] = fromBytes(data);
      }
    } catch (e) {
      throw new Error('backup.invalid');
    }
    if (!files[MAIN]) throw new Error('backup.invalid');
    let state;
    let device = {};
    try {
      const format = formatOf(files[MAIN]);
      if (format > FORMAT) throw new Error('backup.newer');
      if (format < FORMAT) throw new Error('backup.invalid');
      const parts = {};
      for (const [name, text] of Object.entries(files)) if (name === MAIN || RECORDS.test(name)) parts[name] = text;
      state = join(parts);
      if (files[DEVICE]) device = JSON.parse(files[DEVICE]);
    } catch (e) {
      throw new Error(e.message === 'backup.newer' ? e.message : 'backup.invalid');
    }
    if (!state) throw new Error('backup.noDue');
    state.edits = {};
    state.removed = {};
    if (state.baby) {
      state.baby.edits = {};
      state.baby.removed = {};
    }
    return Baby.model.normalize(Baby.merge.withDevice(state, isMap(device) ? device : {}));
  }

  Baby.sync = {
    FORMAT, MAIN, isPart, monthOfFile, hash, fingerprint, formatOf, forThisDevice, split, join, changes, backupFiles, packBackup, readBackup,
  };
})();
