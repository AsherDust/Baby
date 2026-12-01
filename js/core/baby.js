(function () {
  'use strict';
  // 宝宝成长：出生信息，日常记录（亲喂、瓶喂、辅食、睡觉、尿布、体温、用药），身长体重头围和 WHO 百分位，
  // 疫苗日程，里程碑，辅食推荐。内容在 data/baby.js、data/baby-food.js，生长标准在 data/growth.js，这里不碰页面
  const Baby = globalThis.Baby || (globalThis.Baby = {});
  const D = Baby.dates;
  const { pad: pad2, text, isBlank, isClock, isTime, decimal, toNumber, newId, byStart, byDate, hash } = Baby.util;
  const { msg } = Baby.i18n;

  // short：就诊小结里写的
  const SEXES = [{ id: 'boy', name: '男宝', short: '男' }, { id: 'girl', name: '女宝', short: '女' }];
  const TYPES = ['breast', 'bottle', 'food', 'sleep', 'diaper', 'temp', 'med', 'pump'];
  const SIDES = ['left', 'right'];
  const MILKS = [{ id: 'breast', name: '母乳' }, { id: 'formula', name: '配方奶' }];
  // 吃过的食材标一下：爱吃、不爱吃、有反应（起疹子、吐、拉肚子这些）
  const FEELS = [{ id: 'like', name: '爱吃' }, { id: 'dislike', name: '不爱吃' }, { id: 'reaction', name: '有反应' }];
  const METRICS = [
    { id: 'weight', name: '体重', unit: 'kg', range: [0.5, 30] },
    { id: 'length', name: '身长', unit: 'cm', range: [30, 130] },
    { id: 'head', name: '头围', unit: 'cm', range: [20, 60] },
  ];
  // 百分位曲线画这几条：[z 值, 名字]
  const CURVES = [[-1.881, 'P3'], [-1.036, 'P15'], [0, 'P50'], [1.036, 'P85'], [1.881, 'P97']];
  // 出生时量的数比之后的范围窄
  const BIRTH_RANGE = { weight: [0.5, 6.5], length: [30, 65], head: [20, 45] };
  const BOTTLE_ML = [5, 500];
  const PUMP_ML = 500;
  // 存奶按中国疾控中心的建议（比美国 CDC 保守）：冷藏不超过 2 天，冷冻不超过 3 个月；
  // 冷冻的拿到冷藏室解冻，解冻后 24 小时内用完、不能再冻
  const STASH_PLACES = [{ id: 'fridge', name: '冷藏' }, { id: 'freezer', name: '冷冻' }];
  const STASH_LIFE = { fridge: 2 * 86400000, freezer: 90 * 86400000, thawed: 86400000 };
  const STASH_SOON = { fridge: 12 * 3600000, freezer: 14 * 86400000, thawed: 6 * 3600000 };
  // 用掉一袋就记一次瓶喂，袋子能记的量不能超出瓶喂的范围
  const STASH_ML = BOTTLE_ML;
  const TEMP_RANGE = [34, 43];
  const NAME_MAX = 12;
  const TEXT_MAX = 40;
  const NOTE_MAX = 100;
  const LIST_MAX = 200;
  const ID = /^[a-z0-9-]{2,40}$/;

  const isId = (v) => typeof v === 'string' && ID.test(v);
  const { dayOf } = D;
  /** 日常记录按月分开存（本机 IndexedDB、云端的 logs-YYYY-MM.json）都按 UTC 的月份，两边必须一样，所以只在这里写 */
  const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
  /** 日常记录按月分组：{ '2026-10': [记录…] }，每个月里保持原来的顺序 */
  function byMonth(logs) {
    const out = {};
    for (const l of logs) (out[monthOf(l.start)] = out[monthOf(l.start)] || []).push(l);
    return out;
  }
  const secs = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), 4 * 3600) : 0);

  /** 某天 0 点（本地时间）的毫秒数 */
  function dayStart(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  }

  /** 日期 + "08:30" → 毫秒数（本地时间） */
  function msAt(date, time) {
    const [y, m, d] = date.split('-').map(Number);
    const [h, mi] = time.split(':').map(Number);
    return new Date(y, m - 1, d, h, mi).getTime();
  }

  /** 加几个月，日子超出那个月就取月底：1 月 31 日加 1 个月是 2 月底 */
  function addMonths(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const t = m - 1 + n;
    const yy = y + Math.floor(t / 12);
    const mm = ((t % 12) + 12) % 12;
    const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    return `${yy}-${pad2(mm + 1)}-${pad2(Math.min(d, last))}`;
  }

  /** 出生后的年龄：days 出生当天是 0；months 满了几个月，rest 再多几天 */
  function ageOf(birthDate, on) {
    const days = D.diffDays(birthDate, on);
    const [by, bm] = birthDate.split('-').map(Number);
    const [y, m] = on.split('-').map(Number);
    let months = Math.max(0, (y - by) * 12 + (m - bm));
    while (months > 0 && addMonths(birthDate, months) > on) months -= 1;
    return { days, months, rest: days < 0 ? 0 : D.diffDays(addMonths(birthDate, months), on) };
  }

  /** 3 天 / 2 个月 5 天 / 1 岁 3 个月 */
  function ageText({ days, months, rest }) {
    if (days < 0) return '还没出生';
    if (months < 1) return `${days} 天`;
    if (months < 12) return `${months} 个月${rest ? ` ${rest} 天` : ''}`;
    return `${Math.floor(months / 12)} 岁${months % 12 ? ` ${months % 12} 个月` : ''}`;
  }

  /** 月龄的叫法：0 → 出生，8 → 8 月龄，24 → 2 岁 */
  const monthsText = (n) => (n === 0 ? '出生' : n < 24 || n % 12 ? `${n} 月龄` : `${n / 12} 岁`);

  // ---------- 出生 ----------

  /** 大便颜色的编号（data/baby.js 的 pooColors），记的时候和读出来时同一个规则；不像编号的不要 */
  const pooColor = (c) => (typeof c === 'string' && /^[a-z]{3,8}$/.test(c) ? c : '');

  /**
   * 体重（kg，也可以写斤）、身长头围（cm）。手填的和孕期体重一样只认普通的小数（util.decimal），
   * 单位只认这一项的：体重写 cm 不算；存着的数字按范围检查、取两位小数
   */
  function parseMetric(id, v) {
    if (isBlank(v)) return null;
    const { range } = METRICS.find((x) => x.id === id);
    let n;
    if (typeof v === 'number') n = v;
    else {
      const s = String(v).trim();
      const units = id === 'weight' ? /\s*(kg|公斤|千克)$/i : /\s*(cm|厘米)$/i;
      const jin = id === 'weight' && /斤$/.test(s);
      n = decimal(jin ? s.replace(/\s*斤$/, '') : s.replace(units, ''));
      if (jin && n != null) n /= 2;
    }
    return n != null && Number.isFinite(n) && n >= range[0] && n <= range[1] ? Math.round(n * 100) / 100 : null;
  }

  /** 出生表单：{ name, sex, birthDate, birthTime, weight, length, head } */
  function birthError(f, today, dueDate) {
    if (!SEXES.some((s) => s.id === f.sex)) return msg('birth.sexMissing');
    if (!D.isISODate(f.birthDate)) return msg('birth.dateMissing');
    if (f.birthDate > today) return msg('birth.dateFuture');
    if (dueDate && D.diffDays(f.birthDate, dueDate) > 20 * 7) return msg('birth.farFromDue');
    if (f.birthTime && !isClock(f.birthTime)) return msg('birth.timeFormat');
    for (const m of METRICS) {
      if (isBlank(f[m.id])) continue;
      const [lo, hi] = BIRTH_RANGE[m.id];
      const n = parseMetric(m.id, f[m.id]);
      if (n == null || n < lo || n > hi) return msg('birth.range', { name: m.name, min: lo, max: hi, unit: m.unit });
    }
    return null;
  }

  function born(f) {
    const first = { date: f.birthDate, weight: parseMetric('weight', f.weight), length: parseMetric('length', f.length), head: parseMetric('head', f.head) };
    return {
      name: text(f.name, NAME_MAX),
      sex: f.sex,
      birthDate: f.birthDate,
      birthTime: isClock(f.birthTime) ? f.birthTime : '',
      logs: [],
      growth: METRICS.some((m) => first[m.id] != null) ? [first] : [],
      vaccines: {},
      extraVaccines: [],
      exams: {},
      papers: {},
      milestones: {},
      moments: [],
      tried: {},
      foodNotes: {},
      stash: [],
      teeth: {},
      removed: {},
      edits: {},
    };
  }

  /** 改宝宝信息：出生那天量的数也跟着改 */
  function updateBirth(b, f) {
    const old = b.birthDate;
    b.name = text(f.name, NAME_MAX);
    b.sex = f.sex;
    b.birthDate = f.birthDate;
    b.birthTime = isClock(f.birthTime) ? f.birthTime : '';
    b.growth = b.growth.filter((g) => g.date !== old);
    const first = { date: f.birthDate, weight: parseMetric('weight', f.weight), length: parseMetric('length', f.length), head: parseMetric('head', f.head) };
    if (METRICS.some((m) => first[m.id] != null)) setGrowth(b, first);
  }

  // ---------- 清理存储里的数据 ----------

  function normalizeLog(l) {
    if (!l || typeof l !== 'object' || !TYPES.includes(l.type) || !isId(l.id) || !isTime(l.start)) return null;
    const base = { id: l.id, type: l.type, start: l.start, note: text(l.note, NOTE_MAX) };
    const end = isTime(l.end) && l.end >= l.start ? l.end : null;
    switch (l.type) {
      case 'breast': {
        const e = { ...base, end, left: secs(l.left), right: secs(l.right), side: null, since: null };
        if (end == null && SIDES.includes(l.side) && isTime(l.since)) {
          e.side = l.side;
          e.since = l.since;
        } else if (end == null) {
          e.end = l.start + (e.left + e.right) * 1000;
        }
        return e;
      }
      case 'bottle': {
        const ml = Math.round(toNumber(l.ml));
        if (!(ml >= BOTTLE_ML[0] && ml <= BOTTLE_ML[1])) return null;
        return { ...base, ml, milk: MILKS.some((m) => m.id === l.milk) ? l.milk : 'formula' };
      }
      case 'food': {
        const what = text(l.text, TEXT_MAX);
        return what ? { ...base, text: what, amount: text(l.amount, 20), recipe: isId(l.recipe) ? l.recipe : '' } : null;
      }
      case 'sleep':
        return { ...base, end };
      case 'diaper':
        if (!l.pee && !l.poo) return null;
        return { ...base, pee: Boolean(l.pee), poo: Boolean(l.poo), color: l.poo ? pooColor(l.color) : '' };
      case 'temp': {
        const value = Math.round(toNumber(l.value) * 10) / 10;
        if (!(value >= TEMP_RANGE[0] && value <= TEMP_RANGE[1])) return null;
        return { ...base, value, site: ['armpit', 'ear', 'forehead'].includes(l.site) ? l.site : 'armpit' };
      }
      case 'pump': {
        const left = Math.round(toNumber(l.left));
        const right = Math.round(toNumber(l.right));
        const ok = (n) => n >= 0 && n <= PUMP_ML;
        return ok(left) && ok(right) && left + right > 0 ? { ...base, left, right } : null;
      }
      default: {
        const name = text(l.name, 20);
        return name ? { ...base, name, dose: text(l.dose, 20) } : null;
      }
    }
  }

  function normalizeGrowth(g) {
    if (!g || !D.isISODate(g.date)) return null;
    const out = { date: g.date };
    for (const m of METRICS) out[m.id] = g[m.id] == null ? null : parseMetric(m.id, g[m.id]);
    return METRICS.some((m) => out[m.id] != null) ? out : null;
  }

  const datedMap = (raw, ok) => {
    const out = {};
    if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (ok(k) && D.isISODate(v)) out[k] = v;
    return out;
  };

  function foodNotesOf(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [name, v] of Object.entries(raw)) {
      if (text(name, 20) !== name || !name || !v || !FEELS.some((f) => f.id === v.feel)) continue;
      out[name] = { feel: v.feel, note: text(v.note, 40), date: D.isISODate(v.date) ? v.date : null };
    }
    return out;
  }

  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || !D.isISODate(raw.birthDate)) return null;
    const logs = (Array.isArray(raw.logs) ? raw.logs : []).map(normalizeLog).filter(Boolean);
    const seen = new Set();
    const unique = logs.filter((l) => !seen.has(l.id) && seen.add(l.id)).sort(byStart);
    // 同一种计时最多只能有一个在进行，多出来的按开始时间收尾
    for (const type of ['breast', 'sleep']) {
      const open = unique.filter((l) => l.type === type && l.end == null);
      open.slice(0, -1).forEach((l) => {
        if (type === 'breast') {
          l.side = null;
          l.since = null;
          l.end = l.start + (l.left + l.right) * 1000;
        } else {
          l.end = l.start;
        }
      });
    }
    const growth = new Map();
    for (const g of Array.isArray(raw.growth) ? raw.growth : []) {
      const item = normalizeGrowth(g);
      if (item) growth.set(item.date, item);
    }
    // 疫苗、体检：{ 编号: { done 哪天做的, booked 约在哪天 } }
    const bookings = (items) => {
      const out = {};
      if (items && typeof items === 'object') {
        for (const [id, v] of Object.entries(items)) {
          if (!isId(id) || !v || typeof v !== 'object') continue;
          const rec = { done: D.isISODate(v.done) ? v.done : null, booked: D.isISODate(v.booked) ? v.booked : null };
          if (rec.done || rec.booked) out[id] = rec;
        }
      }
      return out;
    };
    // 太多时留最新的（先排好再截）
    const list = (items, fix, order = null) => {
      const out = Array.isArray(items) ? items.map(fix).filter(Boolean) : [];
      return (order ? out.sort(order) : out).slice(-LIST_MAX);
    };
    return {
      name: text(raw.name, NAME_MAX),
      sex: SEXES.some((s) => s.id === raw.sex) ? raw.sex : 'boy',
      birthDate: raw.birthDate,
      birthTime: isClock(raw.birthTime) ? raw.birthTime : '',
      logs: unique,
      growth: [...growth.values()].sort(byDate),
      vaccines: bookings(raw.vaccines),
      extraVaccines: list(raw.extraVaccines, (v) => (v && isId(v.id) && text(v.name, 20) && D.isISODate(v.date)
        ? { id: v.id, name: text(v.name, 20), date: v.date, done: v.done === true } : null)),
      exams: bookings(raw.exams),
      papers: datedMap(raw.papers, isId),
      milestones: datedMap(raw.milestones, isId),
      moments: list(raw.moments, (m) => (m && isId(m.id) && text(m.name, 20) && D.isISODate(m.date) ? { id: m.id, name: text(m.name, 20), date: m.date } : null)),
      tried: datedMap(raw.tried, (k) => text(k, 20) === k && k.length > 0),
      foodNotes: foodNotesOf(raw.foodNotes),
      teeth: datedMap(raw.teeth, (k) => /^[ul][a-e]-[rl]$/.test(k)),
      stash: list(raw.stash, (m) => {
        const ml = m ? Math.round(toNumber(m.ml)) : 0;
        if (!m || !isId(m.id) || !isTime(m.at) || !STASH_PLACES.some((p) => p.id === m.place) || !(ml >= STASH_ML[0] && ml <= STASH_ML[1])) return null;
        return { id: m.id, ml, at: m.at, place: m.place, thawedAt: m.place === 'freezer' && isTime(m.thawedAt) ? m.thawedAt : null };
      }, (x, y) => x.at - y.at),
      removed: Baby.merge.clean(raw.removed),
      edits: Baby.merge.cleanEdits(raw.edits),
    };
  }

  // ---------- 日常记录 ----------

  function insert(b, entry) {
    b.logs.push(entry);
    b.logs.sort(byStart);
    return entry;
  }

  // 日常记录一直按开始的时间排着（新记、改、撤销都会排），按时间找可以二分
  function lowerBound(logs, t) {
    let lo = 0;
    let hi = logs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (logs[mid].start < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** 开始时间在 [from, to) 里的记录，先记的在前 */
  const logsIn = (b, from, to) => b.logs.slice(lowerBound(b.logs, from), lowerBound(b.logs, to));

  // 正在计时的一般是最近的，从后往前找
  function running(b, type) {
    for (let i = b.logs.length - 1; i >= 0; i -= 1) if (b.logs[i].type === type && b.logs[i].end == null) return b.logs[i];
    return null;
  }

  function accrue(e, now) {
    if (e.side && e.since) e[e.side] += Math.max(0, Math.round((now - e.since) / 1000));
    e.since = e.side ? now : null;
  }

  /** 亲喂：开始喂某一边；正在喂另一边就换过去 */
  function startBreast(b, side, now) {
    if (!SIDES.includes(side)) return null;
    const cur = running(b, 'breast');
    if (cur) {
      if (cur.side !== side) {
        accrue(cur, now);
        cur.side = side;
        cur.since = now;
      }
      return cur;
    }
    return insert(b, { id: newId('bf'), type: 'breast', start: now, end: null, left: 0, right: 0, side, since: now, note: '' });
  }

  function stopBreast(b, now) {
    const cur = running(b, 'breast');
    if (!cur) return null;
    accrue(cur, now);
    cur.side = null;
    cur.since = null;
    cur.end = Math.max(now, cur.start);
    return cur;
  }

  /** 两边各喂了几秒，算上正在喂的这一段 */
  function breastSeconds(e, now) {
    const extra = e.side && e.since ? Math.max(0, Math.round((now - e.since) / 1000)) : 0;
    return { left: e.left + (e.side === 'left' ? extra : 0), right: e.right + (e.side === 'right' ? extra : 0) };
  }

  // 下次喂奶按最近 24 小时里两次喂奶的间隔估；隔了 5 小时以上的多半是夜里睡长觉，不算进来
  const FEED_WINDOW = 24 * 3600000;
  const FEED_GAP_MAX = 5 * 3600000;
  const FEED_STALE = 8 * 3600000;

  /**
   * 大约什么时候会饿：{ at（到 5 分钟）, gap 间隔的中位数（分钟）, due 已经到点了 }；
   * 正在亲喂、最近记得太少、上次喂已经过去 8 小时以上时是 null
   */
  function nextFeed(b, now) {
    if (running(b, 'breast')) return null;
    const starts = logsIn(b, now - FEED_WINDOW + 1, now + 1).filter((l) => l.type === 'breast' || l.type === 'bottle').map((l) => l.start);
    const gaps = starts.slice(1).map((t, i) => t - starts[i]).filter((g) => g > 0 && g <= FEED_GAP_MAX).sort((x, y) => x - y);
    const last = starts[starts.length - 1];
    if (gaps.length < 2 || now - last > FEED_STALE) return null;
    const half = gaps.length >> 1;
    const mid = gaps.length % 2 ? gaps[half] : (gaps[half - 1] + gaps[half]) / 2;
    const at = Math.round((last + mid) / 300000) * 300000;
    return { at, gap: Math.round(mid / 60000), due: at <= now };
  }

  function startSleep(b, now) {
    return running(b, 'sleep') || insert(b, { id: newId('sl'), type: 'sleep', start: now, end: null, note: '' });
  }

  function stopSleep(b, now) {
    const cur = running(b, 'sleep');
    if (cur) cur.end = Math.max(now, cur.start);
    return cur;
  }

  /** 尿布马上记一笔：what 是 'pee' / 'poo' / 'both' */
  function quickDiaper(b, what, now) {
    return insert(b, { id: newId('dp'), type: 'diaper', start: now, pee: what !== 'poo', poo: what !== 'pee', color: '', note: '' });
  }

  /**
   * 面板里的表单 → 一条记录的内容；有错时返回 { error }。
   * f: { date, time, note, 以及每种自己的：left/right（分钟）、ml、milk、text、amount、recipe、endTime、pee、poo、color、value、site、name、dose }
   */
  function readLog(type, f, now) {
    if (!TYPES.includes(type)) return { error: msg('log.typeMissing') };
    if (!D.isISODate(f.date) || !isClock(f.time)) return { error: msg('log.whenMissing') };
    const start = msAt(f.date, f.time);
    if (start > now + 60000) return { error: msg('log.future') };
    const out = { type, start, note: text(f.note, NOTE_MAX) };
    switch (type) {
      case 'breast': {
        const left = isBlank(f.left) ? 0 : toNumber(f.left);
        const right = isBlank(f.right) ? 0 : toNumber(f.right);
        if (!(left >= 0 && right >= 0 && left + right > 0 && left + right <= 120)) return { error: msg('log.breastMinutes') };
        return { ...out, left: Math.round(left * 60), right: Math.round(right * 60), end: start + Math.round((left + right) * 60) * 1000, side: null, since: null };
      }
      case 'bottle': {
        const ml = Math.round(toNumber(f.ml));
        if (!(ml >= BOTTLE_ML[0] && ml <= BOTTLE_ML[1])) return { error: msg('log.bottleMl', { min: BOTTLE_ML[0], max: BOTTLE_ML[1] }) };
        return { ...out, ml, milk: MILKS.some((m) => m.id === f.milk) ? f.milk : 'formula' };
      }
      case 'food': {
        const what = text(f.text, TEXT_MAX);
        if (!what) return { error: msg('log.foodMissing') };
        return { ...out, text: what, amount: text(f.amount, 20), recipe: isId(f.recipe) ? f.recipe : '' };
      }
      case 'sleep': {
        if (!isClock(f.endTime)) return { ...out, end: null };
        let end = msAt(f.date, f.endTime);
        if (end <= start) end = msAt(D.addDays(f.date, 1), f.endTime);
        if (end - start > 24 * 3600000) return { error: msg('log.sleepTooLong') };
        if (end > now + 60000) return { error: msg('log.wakeFuture') };
        return { ...out, end };
      }
      case 'diaper':
        if (!f.pee && !f.poo) return { error: msg('log.diaperMissing') };
        return { ...out, pee: Boolean(f.pee), poo: Boolean(f.poo), color: f.poo ? pooColor(f.color) : '' };
      case 'temp': {
        const value = Math.round(toNumber(f.value) * 10) / 10;
        if (!(value >= TEMP_RANGE[0] && value <= TEMP_RANGE[1])) return { error: msg('log.temp', { min: TEMP_RANGE[0], max: TEMP_RANGE[1] }) };
        return { ...out, value, site: ['armpit', 'ear', 'forehead'].includes(f.site) ? f.site : 'armpit' };
      }
      case 'pump': {
        const left = isBlank(f.left) ? 0 : Math.round(toNumber(f.left));
        const right = isBlank(f.right) ? 0 : Math.round(toNumber(f.right));
        if (!(left >= 0 && right >= 0 && left <= PUMP_ML && right <= PUMP_ML && left + right > 0)) return { error: msg('log.pumpMl', { max: PUMP_ML }) };
        return { ...out, left, right };
      }
      default: {
        const name = text(f.name, 20);
        if (!name) return { error: msg('log.medMissing') };
        return { ...out, name, dose: text(f.dose, 20) };
      }
    }
  }

  function addLog(b, fields) {
    if (fields.type === 'sleep' && fields.end == null && running(b, 'sleep')) stopSleep(b, fields.start);
    return insert(b, { id: newId(fields.type.slice(0, 2)), ...fields });
  }

  /** 改一条：在进行中的计时不动结束和正在喂哪边 */
  function updateLog(b, id, fields) {
    const e = b.logs.find((l) => l.id === id);
    if (!e) return null;
    const keep = e.end == null && fields.end === undefined ? { end: null, side: e.side, since: e.since } : {};
    Object.assign(e, fields, keep);
    b.logs.sort(byStart);
    return e;
  }

  function removeLog(b, id) {
    const index = b.logs.findIndex((l) => l.id === id);
    if (index < 0) return null;
    const entry = b.logs.splice(index, 1)[0];
    Baby.merge.drop(b.removed, `log:${id}`, entry);
    return { entry, index };
  }

  /** 删一件「第一次」、一针自费疫苗：{ item, index }，撤销时放回原处 */
  function removeFrom(b, field, tag, id) {
    const index = b[field].findIndex((x) => x.id === id);
    if (index < 0) return null;
    const item = b[field].splice(index, 1)[0];
    Baby.merge.drop(b.removed, `${tag}:${id}`, item);
    return { item, index };
  }
  const removeMoment = (b, id) => removeFrom(b, 'moments', 'moment', id);
  const removeExtraVaccine = (b, id) => removeFrom(b, 'extraVaccines', 'xv', id);

  /** 撤销删除：按时间放回去（中间可能又记了别的，原来的位置不一定对） */
  function restoreLog(b, removed) {
    insert(b, removed.entry);
  }

  /** 某天的记录（按开始的时间算在哪天），新的在前 */
  const dayLogs = (b, date) => logsIn(b, dayStart(date), dayStart(D.addDays(date, 1))).reverse();

  // 睡觉跨过半夜的分到两天：往前找两天以内开始的就够了，再长的只可能是忘了停、还在计时的
  const SLEEP_SPAN = 2 * 24 * 3600000;

  const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

  /** 某天的小结；睡觉按落在这天里的时长算，跨过半夜的分到两天 */
  function daySummary(b, date, now) {
    const logs = dayLogs(b, date);
    const from = dayStart(date);
    const to = dayStart(D.addDays(date, 1));
    const of = (type) => logs.filter((l) => l.type === type);
    const breastSec = of('breast').reduce((s, l) => { const t = breastSeconds(l, now); return s + t.left + t.right; }, 0);
    const sleeps = logsIn(b, from - SLEEP_SPAN, to).filter((l) => l.type === 'sleep');
    const open = running(b, 'sleep');
    if (open && open.start < from - SLEEP_SPAN) sleeps.push(open);
    const sleepMs = sleeps.reduce((s, l) => s + overlap(l.start, l.end ?? now, from, Math.min(to, now)), 0);
    const diapers = of('diaper');
    // 到现在为止最后一次喂奶（不限这一天），从后往前找
    let lastFeed = null;
    for (let i = lowerBound(b.logs, now + 1) - 1; i >= 0 && lastFeed == null; i -= 1) {
      if (b.logs[i].type === 'breast' || b.logs[i].type === 'bottle') lastFeed = b.logs[i].start;
    }
    return {
      logs,
      feeds: of('breast').length + of('bottle').length,
      breastMin: Math.round(breastSec / 60),
      bottleMl: of('bottle').reduce((s, l) => s + l.ml, 0),
      sleepMin: Math.round(sleepMs / 60000),
      diapers: diapers.length,
      pee: diapers.filter((l) => l.pee).length,
      poo: diapers.filter((l) => l.poo).length,
      foods: of('food').length,
      pumps: of('pump').length,
      pumpMl: of('pump').reduce((s, l) => s + l.left + l.right, 0),
      lastFeed,
    };
  }

  // 每天睡多久的参考（含白天小睡）：4 个月以下按美国国家睡眠基金会，4 个月到 5 岁按美国睡眠医学会（美国儿科学会认可）
  const SLEEP_NEED = [[4, [14, 17]], [12, [12, 16]], [36, [11, 14]], [72, [10, 13]]];

  /** 这个月龄每天一般睡几小时 [少, 多]；6 岁以后是 null */
  function sleepNeed(months) {
    const hit = SLEEP_NEED.find(([to]) => months < to);
    return hit ? hit[1] : null;
  }

  /** 最近 7 天（含今天）每天的小结，出生前的日子不算；has 是这天有没有记过东西 */
  function weekSummary(b, today, now) {
    return Array.from({ length: 7 }, (_, i) => D.addDays(today, i - 6)).filter((d) => d >= b.birthDate).map((date) => {
      const s = daySummary(b, date, now);
      return { date, ...s, has: s.logs.length > 0 || s.sleepMin > 0 };
    });
  }

  // ---------- 存奶 ----------

  /** 存一袋：ml 毫升，at 吸的时间，place fridge / freezer；不对的返回 null */
  function addStash(b, { ml, at, place }) {
    const n = Math.round(toNumber(ml));
    if (!(n >= STASH_ML[0] && n <= STASH_ML[1]) || !isTime(at) || !STASH_PLACES.some((p) => p.id === place)) return null;
    const bag = { id: newId('mk'), ml: n, at, place, thawedAt: null };
    b.stash.push(bag);
    b.stash.sort((x, y) => x.at - y.at);
    return bag;
  }

  /** 每袋还能放多久：kind fridge / freezer / thawed，until 最晚什么时候用完，status ok / soon / expired；先吸的在前 */
  function stashRows(b, now) {
    return b.stash.map((bag) => {
      const kind = bag.thawedAt ? 'thawed' : bag.place;
      const until = bag.thawedAt ? Math.min(bag.thawedAt + STASH_LIFE.thawed, bag.at + STASH_LIFE.freezer) : bag.at + STASH_LIFE[bag.place];
      const left = until - now;
      return { ...bag, kind, until, left, status: left <= 0 ? 'expired' : left <= STASH_SOON[kind] ? 'soon' : 'ok' };
    });
  }

  /** 冷冻的拿去解冻 */
  function thawStash(b, id, now) {
    const bag = b.stash.find((x) => x.id === id);
    if (!bag || bag.place !== 'freezer' || bag.thawedAt) return null;
    bag.thawedAt = now;
    return bag;
  }

  function removeStash(b, id) {
    const index = b.stash.findIndex((x) => x.id === id);
    if (index < 0) return null;
    const bag = b.stash.splice(index, 1)[0];
    Baby.merge.drop(b.removed, `stash:${id}`, bag);
    return { bag, index };
  }

  function restoreStash(b, removed) {
    b.stash.splice(Math.min(removed.index, b.stash.length), 0, removed.bag);
  }

  /** 用掉一袋：从存奶里拿掉，记成一次母乳瓶喂；返回 { bag, index, log }，撤销用 */
  function useStash(b, id, now) {
    const removed = removeStash(b, id);
    if (!removed) return null;
    const log = insert(b, { id: newId('bo'), type: 'bottle', start: now, ml: removed.bag.ml, milk: 'breast', note: '存奶' });
    return { ...removed, log };
  }

  // ---------- 身长体重头围、WHO 百分位 ----------

  function growthError(b, f, today) {
    if (!D.isISODate(f.date)) return msg('growth.dateMissing');
    if (f.date > today) return msg('form.notFuture');
    if (f.date < b.birthDate) return msg('growth.beforeBirth');
    if (METRICS.every((m) => isBlank(f[m.id]))) return msg('growth.empty');
    for (const m of METRICS) {
      if (!isBlank(f[m.id]) && parseMetric(m.id, f[m.id]) == null) return msg('growth.range', { name: m.name, min: m.range[0], max: m.range[1], unit: m.unit });
    }
    return null;
  }

  /** 同一天只留一条，返回被替换掉的那条（没有就是 null） */
  function setGrowth(b, f) {
    const previous = b.growth.find((g) => g.date === f.date) || null;
    const item = { date: f.date };
    for (const m of METRICS) item[m.id] = parseMetric(m.id, f[m.id]);
    b.growth = b.growth.filter((g) => g.date !== f.date).concat(item).sort(byDate);
    return previous;
  }

  function removeGrowth(b, date) {
    const index = b.growth.findIndex((g) => g.date === date);
    if (index < 0) return null;
    const hit = b.growth.splice(index, 1)[0];
    Baby.merge.drop(b.removed, `growth:${date}`, hit);
    return hit;
  }

  /** 撤销：把一次生长记录放回去（同一天的换成它），按日期排好 */
  function restoreGrowth(b, item) {
    b.growth = b.growth.filter((g) => g.date !== item.date).concat(item).sort(byDate);
  }

  /** 某天的 L、M、S：按周取的点之间线性插值；超出 0–2 岁返回 null */
  function lmsAt(std, metric, sex, day) {
    const days = std.days;
    if (day < 0 || day > days[days.length - 1]) return null;
    const rows = std[metric][sex];
    let i = days.findIndex((d) => d >= day);
    if (days[i] === day) return rows[i];
    i -= 1;
    const t = (day - days[i]) / (days[i + 1] - days[i]);
    return rows[i].map((v, k) => v + (rows[i + 1][k] - v) * t);
  }

  function zScore(std, metric, sex, day, value) {
    const lms = lmsAt(std, metric, sex, day);
    if (!lms || !(value > 0)) return null;
    const [L, M, S] = lms;
    return L ? (Math.pow(value / M, L) - 1) / (L * S) : Math.log(value / M) / S;
  }

  function valueAt(std, metric, sex, day, z) {
    const [L, M, S] = lmsAt(std, metric, sex, day);
    return L ? M * Math.pow(1 + L * S * z, 1 / L) : M * Math.exp(S * z);
  }

  /** 标准正态分布的累积概率（Abramowitz–Stegun 7.1.26，误差在 1e-7 以内） */
  function normalCdf(z) {
    const x = Math.abs(z) / Math.SQRT2;
    const t = 1 / (1 + 0.3275911 * x);
    const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
  }

  /** 大约第几百分位：每 100 个同龄同性别的宝宝里排第几 */
  const percentile = (z) => Math.min(99, Math.max(1, Math.round(normalCdf(z) * 100)));

  /** 偏低（低于 P3）/ 偏高（高于 P97）/ 正常 */
  const growthLevel = (z) => (z < -1.881 ? 'low' : z > 1.881 ? 'high' : 'ok');

  /** 每次量的数，带上那天几天大、在第几百分位 */
  function growthRows(b, std) {
    return b.growth.map((g) => {
      const day = D.diffDays(b.birthDate, g.date);
      const z = {};
      for (const m of METRICS) z[m.id] = g[m.id] == null ? null : zScore(std, m.id, b.sex, day, g[m.id]);
      return { ...g, day, z };
    });
  }

  /** 生长曲线画到第几天：比现在多画两个月，至少半年，最多到两岁（WHO 数据到 730 天） */
  const growthMaxDay = (days) => Math.min(730, Math.max(183, days + 61));

  /** 百分位曲线：[{ label, points: [[天, 数值]] }]，画到 maxDay 为止 */
  function curves(std, metric, sex, maxDay) {
    const days = std.days.filter((d) => d <= maxDay);
    if (days[days.length - 1] < maxDay && maxDay <= std.days[std.days.length - 1]) days.push(maxDay);
    return CURVES.map(([z, label]) => ({ label, points: days.map((d) => [d, valueAt(std, metric, sex, d, z)]) }));
  }

  // ---------- 疫苗和儿保体检共用的 ----------
  // 两种的每一行都有 status（done / late / due / soon / later）、booked（约的日子），
  // 和最早可以去的日子：疫苗叫 due，体检叫 from（下面的 key）

  // 离最早可以去的日子这么多天以内算「快到了」
  const SOON_DAYS = 14;

  /** 下一个：还没做、也没过时间的里面，约好的日子或最早可以去的日子最近的 */
  function nextPlanned(rows, key) {
    const open = rows.filter((r) => r.status !== 'done' && r.status !== 'late');
    return open.sort((a, b) => ((a.booked || a[key]) < (b.booked || b[key]) ? -1 : 1))[0] || null;
  }

  /** 今天、明天约了的，和没约、今天刚好可以去的 */
  function plannedReminders(rows, today, key) {
    const tomorrow = D.addDays(today, 1);
    return rows.filter((r) => r.status !== 'done' && (r.booked ? r.booked === today || r.booked === tomorrow : r[key] === today));
  }

  /** 记下做完、约好的日子；两样都空了就整条去掉 */
  function setPlanned(map, id, patch) {
    const rec = { done: null, booked: null, ...(map[id] || {}), ...patch };
    if (rec.done || rec.booked) map[id] = rec;
    else delete map[id];
  }

  /** 要导出到日历的行：约的日子还没过就按约的；否则去掉约的日子，最早可以去的日子已经过了的放今天 */
  function planned(rows, today, key, keep) {
    return rows.filter(keep).map((r) => (r.booked && r.booked >= today ? r : { ...r, booked: null, [key]: r[key] < today ? today : r[key] }));
  }

  // ---------- 疫苗 ----------

  /** 每一针：最早可以打的日子、建议打完的日子，状态 done / late（过了建议时间）/ due（可以打了）/ soon（两周内）/ later */
  function vaccineRows(b, book, today) {
    return book.vaccines.map(([id, name, dose, from, by, note]) => {
      const rec = b.vaccines[id] || {};
      const due = addMonths(b.birthDate, from);
      const deadline = by == null ? null : addMonths(b.birthDate, by);
      let status = 'later';
      if (rec.done) status = 'done';
      else if (deadline && today >= deadline) status = 'late';
      else if (today >= due) status = 'due';
      else if (D.diffDays(today, due) <= SOON_DAYS) status = 'soon';
      return { id, name, dose, from, by, note, due, deadline, done: rec.done || null, booked: rec.booked || null, status, when: monthsText(from) };
    });
  }

  /**
   * 下一针：还没打、也没过建议时间的里面，约好的日子或最早可以打的日子最近的那针。
   * 过了建议时间的另外提醒（和儿保体检一样）
   */
  const nextVaccine = (rows) => nextPlanned(rows, 'due');

  /** 今天、明天约了的，和今天刚好可以打的 */
  const vaccineReminders = (rows, today) => plannedReminders(rows, today, 'due');

  const setVaccine = (b, id, patch) => setPlanned(b.vaccines, id, patch);

  /**
   * 导出到日历的疫苗：还没打的都导出，过了建议时间的还要补打，也导出（体检过了窗口就不导出了）；
   * 没约、或者约的日子已经过了的，放在可以打的那天，那天已经过了就放今天
   */
  const calendarVaccines = (b, book, today) => planned(vaccineRows(b, book, today), today, 'due', (r) => r.status !== 'done');

  function addExtraVaccine(b, f) {
    const v = { id: newId('xv'), name: text(f.name, 20), date: f.date, done: f.done === true };
    b.extraVaccines.push(v);
    b.extraVaccines.sort(byDate);
    return v;
  }

  // ---------- 儿保体检 ----------

  /**
   * 每次体检的时间窗口 [from, to] 和状态：done 做过了 / late 过了窗口没记 / due 在窗口里 / soon 两周内开始 / later；
   * 按月龄的从满月那天到这个月龄的第 29 天，按天的是出生后第几天到第几天
   */
  function examRows(b, book, today) {
    return book.exams.map((e) => {
      const rec = b.exams[e.id] || {};
      const from = e.months != null ? addMonths(b.birthDate, e.months) : D.addDays(b.birthDate, e.days[0]);
      const to = e.months != null ? D.addDays(from, 29) : D.addDays(b.birthDate, e.days[1]);
      let status = 'later';
      if (rec.done) status = 'done';
      else if (today > to) status = 'late';
      else if (today >= from) status = 'due';
      else if (D.diffDays(today, from) <= SOON_DAYS) status = 'soon';
      return {
        id: e.id, name: e.name, who: e.who || 'baby', where: e.where || book.examWhere, items: e.items, watch: e.watch || [], note: e.note || '',
        from, to, done: rec.done || null, booked: rec.booked || null, status,
      };
    });
  }

  /** 下一次：还没做、也没过时间的里面，约好的日子或者窗口开始那天最近的 */
  const nextExam = (rows) => nextPlanned(rows, 'from');

  /** 今天、明天约了体检的，和今天刚好可以去的 */
  const examReminders = (rows, today) => plannedReminders(rows, today, 'from');

  /** 导出到日历的体检：还没做、窗口还没过的；没约、或者约的日子已经过了的，放在窗口开始那天，那天已经过了就放今天 */
  const calendarExams = (b, book, today) => planned(examRows(b, book, today), today, 'from', (r) => r.status !== 'done' && r.status !== 'late');

  /**
   * 宝宝的疫苗、体检该弹的系统通知：约好的那天 7 点后一次，前一天 18 点后一次（和孕期产检一样）；
   * notified 是已经弹过的（state.notified），同一个键不再弹
   */
  function pendingNotifications(b, book, today, hour, notified) {
    const tomorrow = D.addDays(today, 1);
    const plans = [
      ...vaccineRows(b, book, today).map((r) => ({ r, key: `vx-${r.id}`, what: `打疫苗：${r.name}第 ${r.dose} 剂`, body: '带上预防接种证；打完在接种门诊留观 30 分钟。' })),
      ...examRows(b, book, today).map((r) => ({ r, key: `ex-${r.id}`, what: `体检：${r.name}`, body: r.where })),
    ];
    const out = [];
    for (const { r, key, what, body } of plans) {
      if (r.status === 'done' || !r.booked) continue;
      let when;
      if (r.booked === today && hour >= 7) when = ['day', '今天'];
      else if (r.booked === tomorrow && hour >= 18) when = ['eve', '明天'];
      else continue;
      const k = `${key}@${r.booked}#${when[0]}`;
      if (!notified[k]) out.push({ key: k, title: `${when[1]}${what}`, body });
    }
    return out;
  }

  /** 疫苗、体检有没有要宝宝页留意的：今天明天约了的、今天刚好可以打的、过了时间还没记的（底部「宝宝」的红点） */
  function needsAttention(b, book, today) {
    const vaccines = vaccineRows(b, book, today);
    const exams = examRows(b, book, today);
    return vaccineReminders(vaccines, today).length > 0 || examReminders(exams, today).length > 0
      || vaccines.some((r) => r.status === 'late') || exams.some((r) => r.status === 'late');
  }

  const setExam = (b, id, patch) => setPlanned(b.exams, id, patch);

  /** 过了时间没记的，一起记成做过了（日子按约的那天，没约就按窗口开始那天）；返回改之前的样子，撤销用 */
  function markPastExams(b, book, today) {
    const before = { ...b.exams };
    for (const r of examRows(b, book, today)) if (r.status === 'late') setExam(b, r.id, { done: r.booked || r.from });
    return before;
  }

  // ---------- 出生后要办的事 ----------

  /**
   * 每件事：done 办好的日子；wait 还没办好的前置事项；by 最好在哪天前办；
   * status：done / waiting（前面的还没办好）/ late（过了最好办的日子）/ soon（两周内到期）/ todo
   */
  function paperRows(b, book, today) {
    return book.papers.map((p) => {
      const done = b.papers[p.id] || null;
      const wait = (p.after || []).filter((id) => !b.papers[id]);
      let by = null;
      if (p.by && p.by.months) by = addMonths(b.birthDate, p.by.months);
      if (p.by && p.by.years) by = `${Number(b.birthDate.slice(0, 4)) + p.by.years}-12-31`;
      let status = 'todo';
      if (done) status = 'done';
      else if (wait.length) status = 'waiting';
      else if (by && today > by) status = 'late';
      else if (by && D.diffDays(today, by) <= SOON_DAYS) status = 'soon';
      return { ...p, done, wait, by, status };
    });
  }

  /** 下一件：前面都办好了的里面最靠前的，没有就是还没办的第一件 */
  function nextPaper(rows) {
    const open = rows.filter((r) => !r.done);
    return open.find((r) => !r.wait.length) || open[0] || null;
  }

  /** 勾上或取消；返回勾之前的日子，撤销用 */
  function togglePaper(b, id, today) {
    const before = b.papers[id] || null;
    if (before) delete b.papers[id];
    else b.papers[id] = today;
    return before;
  }

  // ---------- 长牙 ----------

  /** 20 颗乳牙：{ id, jaw, pos, side, name, from, to, date, status }；status done 长了 / now 这阵子一般会长 / past 一般已经长了 / later */
  function teethRows(b, book, today) {
    const months = ageOf(b.birthDate, today).months;
    return book.teeth.flatMap(([id, jaw, pos, name, from, to]) => ['r', 'l'].map((side) => {
      const key = `${id}-${side}`;
      const date = b.teeth[key] || null;
      let status = 'later';
      if (date) status = 'done';
      else if (months >= to) status = 'past';
      else if (months >= from) status = 'now';
      return { id: key, jaw, pos, side, name: `${name}（${side === 'r' ? '右' : '左'}）`, kind: name, from, to, date, status };
    }));
  }

  /** 长了几颗、第一颗、接下来一般长哪种、算不算出牙晚 */
  function teethSummary(rows, b, book, today) {
    const done = rows.filter((r) => r.date).sort(byDate);
    const next = rows.filter((r) => !r.date).sort((x, y) => x.from - y.from || x.to - y.to)[0] || null;
    return { count: done.length, first: done[0] || null, next, late: !done.length && !b.milestones.tooth && ageOf(b.birthDate, today).months >= book.teethLate };
  }

  /** 记一颗（date 为空就是改回还没长）；里程碑「长出第一颗牙」跟着最早长的那颗；返回原来的日子 */
  function setTooth(b, id, date) {
    const before = b.teeth[id] || null;
    if (date) b.teeth[id] = date;
    else delete b.teeth[id];
    const dates = Object.values(b.teeth).sort();
    if (dates.length && (!b.milestones.tooth || dates[0] < b.milestones.tooth || b.milestones.tooth === before)) b.milestones.tooth = dates[0];
    else if (!dates.length && before && b.milestones.tooth === before) delete b.milestones.tooth;
    return before;
  }

  // ---------- 里程碑 ----------

  /** 预设的里程碑：done 记过了 / now 多数宝宝这阵子会 / soon 还早 / past 一般已经会了，还没记 */
  function milestoneRows(b, book, today) {
    const age = ageOf(b.birthDate, today).months;
    return book.milestones.map(([id, name, from, to]) => {
      const date = b.milestones[id] || null;
      let status = 'soon';
      if (date) status = 'done';
      else if (age >= to) status = 'past';
      else if (age >= from) status = 'now';
      return { id, name, from, to, date, status, at: date ? ageOf(b.birthDate, date) : null };
    });
  }

  function addMoment(b, name, date) {
    const m = { id: newId('mo'), name: text(name, 20), date };
    b.moments.push(m);
    b.moments.sort(byDate);
    return m;
  }

  // ---------- 体温 ----------

  /** cool 偏低 / normal / low 低热 / mid 中等发热 / high 高热；按部位换算。days：量的时候出生几天，新生儿偏低的线高一些 */
  function tempLevel(book, value, site, days = null) {
    const [, , from] = book.feverSites.find(([id]) => id === site) || book.feverSites[0];
    if (value < from - (days != null && days < book.newbornDays ? 1 : 1.5)) return 'cool';
    const over = Math.round((value - from) * 10) / 10;
    if (over < 0) return 'normal';
    if (over < 0.6) return 'low';
    if (over < 1.6) return 'mid';
    return 'high';
  }

  const isFever = (level) => level === 'low' || level === 'mid' || level === 'high';
  /** 记下的一次体温：按量的那天宝宝出生几天算 */
  const tempOf = (book, b, l) => tempLevel(book, l.value, l.site, D.diffDays(b.birthDate, dayOf(l.start)));

  // ---------- 辅食 ----------

  /** 现在在哪个阶段；不满 6 个月返回 null */
  function foodStage(book, months) {
    if (months < 6) return null;
    return book.foodStages.find((s) => months >= s.from && months < s.to) || book.foodStages[book.foodStages.length - 1];
  }

  /** 这道菜里还没吃过的食材 */
  const newFoods = (food, b, recipe) => recipe.items.map((i) => i[0]).filter((n) => !food.plain.includes(n) && !b.tried[n]);

  /** 这道菜里宝宝吃了有过反应的食材 */
  const reactionsIn = (b, recipe) => recipe.items.map((i) => i[0]).filter((n) => b.foodNotes[n] && b.foodNotes[n].feel === 'reaction');

  /** 标一下吃得怎么样；feel 为空就是不标了 */
  function setFoodNote(b, name, feel, note, date) {
    if (!FEELS.some((f) => f.id === feel)) delete b.foodNotes[name];
    else b.foodNotes[name] = { feel, note: text(note, 40), date };
  }

  /**
   * 今天做什么：从现在这个阶段和更早的里挑，按日期轮着来。
   * 一天最多一道带新食材的（新食材也只能有一样），刚加过新食材的 3 天里不再加；刚开始优先补铁的
   */
  function foodToday(food, book, b, date) {
    const months = ageOf(b.birthDate, date).months;
    const stage = foodStage(book, Math.max(months, 6));
    const pool = food.recipes.filter((r) => r.stage <= stage.from && !reactionsIn(b, r).length)
      .sort((x, y) => hash(`${date}/${x.id}`) - hash(`${date}/${y.id}`));
    const recent = Object.values(b.tried).some((d) => D.diffDays(d, date) < 3);
    const iron = Object.keys(b.tried).length < 3;
    const fresh = recent ? [] : pool.filter((r) => newFoods(food, b, r).length === 1)
      .sort((x, y) => (iron ? (y.good.includes('iron') ? 1 : 0) - (x.good.includes('iron') ? 1 : 0) : 0));
    const known = pool.filter((r) => newFoods(food, b, r).length === 0);
    const count = months < 7 ? 2 : 3;
    return [...fresh.slice(0, 1), ...known].slice(0, count);
  }

  /** 吃过哪些：从辅食记录里来，也可以自己点 */
  function markTried(food, b, recipe, date) {
    for (const [name] of recipe.items) if (!food.plain.includes(name) && (!b.tried[name] || b.tried[name] > date)) b.tried[name] = date;
  }

  function toggleTried(b, name, date) {
    if (b.tried[name]) delete b.tried[name];
    else b.tried[name] = date;
    return Boolean(b.tried[name]);
  }

  /** 辅食里出现过的所有食材，按第一次出现的阶段排 */
  function foodList(food) {
    const out = [];
    for (const r of [...food.recipes].sort((x, y) => x.stage - y.stage)) {
      for (const [name] of r.items) if (!food.plain.includes(name) && !out.includes(name)) out.push(name);
    }
    return out;
  }

  Baby.baby = {
    SEXES,
    MILKS,
    FEELS,
    STASH_PLACES,
    STASH_ML,
    METRICS,
    parseMetric,
    dayOf,
    monthOf,
    byMonth,
    dayStart,
    msAt,
    addMonths,
    ageOf,
    ageText,
    monthsText,
    birthError,
    born,
    updateBirth,
    normalize,
    running,
    logsIn,
    startBreast,
    stopBreast,
    breastSeconds,
    startSleep,
    stopSleep,
    quickDiaper,
    readLog,
    addLog,
    updateLog,
    removeLog,
    restoreLog,
    dayLogs,
    daySummary,
    growthError,
    setGrowth,
    removeGrowth,
    restoreGrowth,
    lmsAt,
    zScore,
    valueAt,
    normalCdf,
    percentile,
    growthLevel,
    growthRows,
    curves,
    growthMaxDay,
    vaccineRows,
    nextVaccine,
    vaccineReminders,
    calendarVaccines,
    setVaccine,
    addExtraVaccine,
    examRows,
    nextExam,
    examReminders,
    calendarExams,
    needsAttention,
    pendingNotifications,
    setExam,
    markPastExams,
    paperRows,
    nextPaper,
    togglePaper,
    nextFeed,
    sleepNeed,
    weekSummary,
    removeMoment,
    removeExtraVaccine,
    addStash,
    stashRows,
    thawStash,
    removeStash,
    restoreStash,
    useStash,
    reactionsIn,
    setFoodNote,
    teethRows,
    teethSummary,
    setTooth,
    milestoneRows,
    addMoment,
    tempLevel,
    tempOf,
    isFever,
    foodStage,
    newFoods,
    foodToday,
    markTried,
    toggleTried,
    foodList,
  };
})();
