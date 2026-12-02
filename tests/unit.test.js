/* global load, print, readFile */
// 不碰页面的模块（js/core 和故事目录）按 index.html 里的顺序加载
const PAGE = readFile('index.html');
[...PAGE.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((src) => !src.startsWith('js/app/')).forEach((src) => load(src));

const { dates: D, content: C, stories: St, model: M, storage: S, calendar: Cal, chart: Chart } = globalThis.Baby;
// 核心逻辑返回的 msg() 在中文词典里是哪句话；null 还是 null
const zh = (m) => (m == null ? m : globalThis.Baby.i18n.t(m));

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

function ok(cond, label = '断言失败') {
  if (!cond) throw new Error(label);
}

const utf8Bytes = (s) => unescape(encodeURIComponent(s)).length;

// 预产期 2027-01-29 → 末次月经 2026-04-24；2026-10-12 正好是 24⁺³ 周
const DUE = '2027-01-29';

// ---------- dates ----------

test('孕早、中、晚期只在 D.TRIMESTERS 一处定义：分段、名字、周数文案对得上', () => {
  eq(D.TRIMESTERS.map((t) => [t.from, t.to]), [[0, 98], [98, 196], [196, 280]]);
  for (let d = 0; d < 300; d += 1) {
    const t = D.TRIMESTERS.find((x) => d >= x.from && (d < x.to || x.n === 3));
    if (D.trimester(d) !== t.n) throw new Error(`第 ${d} 天分错了`);
  }
  eq(D.TRIMESTERS.map((t) => t.weeks), [`1–${98 / 7 - 1} 周`, `14–${196 / 7 - 1} 周`, '28 周起'], '周数文案和天数一致');
  eq(D.TRIMESTER_NAMES, { 1: '孕早期', 2: '孕中期', 3: '孕晚期' });
});

test('删过的标记里的指纹算法不能变：以前存下的标记要还认得', () => {
  const Mg = globalThis.Baby.merge;
  eq([Mg.sign({ a: 1, b: '中文' }), Mg.sign({ id: 'w', kg: 52.5, date: '2026-10-12' }), Mg.sign([]), Mg.sign({ text: '😀长一点的文字'.repeat(20) })],
    ['1e75de4d', 'af9bab13', '741638a5', 'c994f51e']);
});

test('记「删过」用的标签都在合并的表里：写错一个字，删除就同步不过去', () => {
  const Mg = globalThis.Baby.merge;
  const used = [];
  for (const f of ['js/core/model.js', 'js/core/baby.js', 'js/core/journal.js']) {
    const src = readFile(f);
    for (const m of src.matchAll(/merge\.drop\([^,]+,\s*`([a-z]+):/gi)) used.push([f, m[1]]);
    for (const m of src.matchAll(/Mg\.drop\([^,]+,\s*`([a-z]+):/g)) used.push([f, m[1]]);
    for (const m of src.matchAll(/removeFrom\(b,\s*'[a-zA-Z]+',\s*'([a-z]+)'/g)) used.push([f, m[1]]);
  }
  ok(used.length >= 15, `找到的 drop 调用太少了：${used.length}`);
  const bad = used.filter(([, tag]) => !Mg.TAGS.includes(tag));
  eq(bad, [], '不在合并表里的标签');
});

test('孕期跨过闰年的 2 月 29 日：预产期、孕周、某个孕周的日子都算上这一天', () => {
  const due = D.dueFromLmp('2027-11-01');
  eq([due, D.lmpFromDue(due)], ['2028-08-07', '2027-11-01'], '末次月经 2027-11-01 加 280 天，中间有 2028-02-29');
  eq(['2028-02-28', '2028-02-29', '2028-03-01'].map((d) => D.gestation(due, d)), [{ days: 119, weeks: 17, day: 0 }, { days: 120, weeks: 17, day: 1 }, { days: 121, weeks: 17, day: 2 }]);
  eq(D.dateAtGestation(due, 120), '2028-02-29');
});

test('util 的小工具', () => {
  const U = globalThis.Baby.util;
  eq([U.pad(3), U.pad(12), U.text('  ab  ', 1), U.text(5, 3), U.isBlank(' '), U.isBlank(0), U.isBlank(null)], ['03', '12', 'a', '', true, false, true]);
  eq([U.isClock('23:59'), U.isClock('24:00'), U.isClock('9:00'), U.isTime(1), U.isTime(0), U.isTime(NaN)], [true, false, false, true, false, false]);
  eq([U.toNumber('5,5'), U.toNumber(' 7 '), U.toNumber(3), Number.isNaN(U.toNumber('abc')), U.toNumber(''), U.toNumber(null)], [5.5, 7, 3, true, 0, 0], '空的是 0：要区分没填先用 isBlank');
  eq([U.decimal('5.25'), U.decimal('5，2'), U.decimal('1e1'), U.decimal('5.255'), U.decimal('')], [5.25, 5.2, null, null, null]);
  eq([U.hash('abc'), U.hash('')], [440920331, 2166136261], 'FNV-1a');
  ok(/^x-[0-9a-z]+$/.test(U.newId('x')) && U.newId('x') !== U.newId('x'), '编号带前缀，每次不同');
  const list = [1, 3];
  U.putBack(list, 1, 2);
  eq([list, [{ date: '2026-02-01' }, { date: '2026-01-01' }].sort(U.byDate).map((x) => x.date)], [[1, 2, 3], ['2026-01-01', '2026-02-01']]);
});

test('isISODate 能识别闰年和非法日期', () => {
  eq(D.isISODate('2028-02-29'), true);
  eq(D.isISODate('2026-02-29'), false);
  eq(D.isISODate('2026-13-01'), false);
  eq(D.isISODate('2026-1-01'), false);
  eq(D.isISODate(null), false);
});

test('日期加减跨月跨年', () => {
  eq(D.addDays('2026-12-31', 1), '2027-01-01');
  eq(D.addDays('2028-03-01', -1), '2028-02-29');
  eq(D.diffDays('2026-10-12', DUE), 109);
  eq(D.diffDays(DUE, '2026-10-12'), -109);
});

test('预产期与末次月经互推（280 天）', () => {
  eq(D.lmpFromDue(DUE), '2026-04-24');
  eq(D.dueFromLmp('2026-04-24'), DUE);
});

test('孕龄计算', () => {
  eq(D.gestation(DUE, '2026-10-12'), { days: 171, weeks: 24, day: 3 });
  eq(D.gestation(DUE, DUE), { days: 280, weeks: 40, day: 0 });
  eq(D.gestation(DUE, '2026-04-20'), { days: -4, weeks: -1, day: 3 });
  eq(D.dateAtGestation(DUE, 84), '2026-07-17');
});

test('孕期阶段分界：14 周、28 周', () => {
  eq([97, 98, 195, 196].map(D.trimester), [1, 2, 2, 3]);
});

test('孕周与窗口的写法', () => {
  eq(D.formatGA(171), '24⁺³');
  eq(D.formatGA(168), '24');
  eq(D.formatWindow(77, 97), '11–13⁺⁶ 周');
  eq(D.formatWindow(196, 202), '28 周');
  eq(D.formatWindow(168, 195), '24–27⁺⁶ 周');
});

test('日期显示', () => {
  eq(D.formatDate('2026-10-15', { weekday: true }), '10月15日 周四');
  eq(D.formatDate(DUE, { relativeTo: '2026-10-12' }), '2027年1月29日');
  eq(D.formatDate('2026-11-02', { relativeTo: '2026-10-12' }), '11月2日');
  eq(D.weekday('2026-10-12'), '一');
  eq([0, 1, 2, 5, -1, -2, -6].map(D.formatRelative), ['今天', '明天', '后天', '5 天后', '昨天', '前天', '6 天前']);
});

// ---------- content ----------

test('宝宝大小覆盖 4–42 周且连续', () => {
  eq(C.SIZES.map((s) => s.week), Array.from({ length: 39 }, (_, i) => i + 4));
  eq(C.babyAt(2).week, 4);
  eq(C.babyAt(60).week, 42);
  eq(C.babyAt(24).name, '玉米');
});

test('每一周都有小提醒', () => {
  for (let w = 0; w <= 44; w += 1) ok(C.tipAt(w), `第 ${w} 周没有提醒`);
});

test('产检模板：id 唯一、窗口合理、按孕周排序', () => {
  const list = C.defaultCheckups();
  eq(new Set(list.map((c) => c.id)).size, list.length, 'id 重复');
  for (const c of list) ok(c.start <= c.target && c.target <= c.end, `${c.title} 窗口不对`);
  const targets = list.map((c) => c.target);
  eq(targets, targets.slice().sort((a, b) => a - b), '没按孕周排');
});

test('产检提示里待产包的说法和首页一致：32 周起收拾，36 周前备齐', () => {
  const bagTips = C.defaultCheckups().filter((c) => /待产包/.test(c.tip || ''));
  ok(bagTips.length > 0, '有提到待产包的提示');
  for (const c of bagTips) ok(!(c.target >= 36 * 7 && /收拾起来|开始收拾/.test(c.tip)), `${c.title}：36 周了还说「开始收拾」`);
});

test('产检模板每次返回新副本', () => {
  const a = C.defaultCheckups();
  a[0].items.push('改坏');
  a[0].done = true;
  const b = C.defaultCheckups();
  ok(!b[0].items.includes('改坏') && b[0].done === false);
});

test('待产包默认清单：id 唯一、名字不重复、每个分类都有东西', () => {
  const list = C.defaultBag();
  eq(new Set(list.map((b) => b.id)).size, list.length, 'id 重复');
  eq(new Set(list.map((b) => b.name)).size, list.length, '名字重复');
  const groups = C.BAG_GROUPS.map((g) => g.id);
  for (const b of list) ok(groups.includes(b.group) && !b.done && !b.custom, `${b.name} 不对`);
  for (const g of groups) ok(list.some((b) => b.group === g), `${g} 分类是空的`);
  list[0].done = true;
  eq(C.defaultBag()[0].done, false, '应该每次返回新副本');
});

// ---------- model：体重 ----------

test('解析体重输入', () => {
  eq(M.parseKg('56.2'), 56.2);
  eq(M.parseKg(' 56,2 '), 56.2);
  eq(M.parseKg('56.2kg'), 56.2);
  eq(M.parseKg('56.25 公斤'), 56.25);
  eq(M.parseKg('112斤'), 56);
  eq(M.parseKg(52), 52);
  eq(['', 'abc', '20', '300', '56.256', '5 6', null].map(M.parseKg), [null, null, null, null, null, null, null]);
});

test('体重显示', () => {
  eq([56, 56.2, 56.25].map(M.formatKg), ['56.0', '56.2', '56.25']);
  eq([0.3, -0.25, 0, 0.001].map(M.formatKgDiff), ['+0.3', '−0.25', '±0', '±0']);
});

test('同一天的体重只保留一条，按日期排好', () => {
  const s = M.createState({ dueDate: DUE });
  M.upsertWeight(s, '2026-10-12', 56.2);
  M.upsertWeight(s, '2026-10-01', 55.4);
  M.upsertWeight(s, '2026-10-12', 56.4);
  eq(s.weights, [{ date: '2026-10-01', kg: 55.4 }, { date: '2026-10-12', kg: 56.4 }]);
  eq(M.removeWeight(s, '2026-10-01'), { date: '2026-10-01', kg: 55.4 });
  eq(M.removeWeight(s, '2026-10-01'), null);
  eq(s.weights.length, 1);
});

test('体重小结：变化、累计增重、今天是否已记', () => {
  const s = M.createState({ dueDate: DUE, preWeight: 52 });
  M.upsertWeight(s, '2026-10-05', 55.9);
  M.upsertWeight(s, '2026-10-12', 56.2);
  const today = M.weightSummary(s, '2026-10-12');
  eq(today.change, 0.3);
  eq(today.gain, 4.2);
  eq(today.todayEntry, { date: '2026-10-12', kg: 56.2 });
  const later = M.weightSummary(s, '2026-10-15');
  eq(later.todayEntry, null);
  eq(later.daysSinceLast, 3);
  const noPre = M.weightSummary(M.createState({ dueDate: DUE }), '2026-10-12');
  eq([noPre.latest, noPre.gain, noPre.daysSinceLast], [null, null, null]);
});

test('解析身高输入：厘米、米都认', () => {
  eq(['160', '160cm', ' 160 厘米', '1.6', '1.65m', '1.58米', '165.5', 158].map(M.parseHeight), [160, 160, 160, 160, 165, 158, 165.5, 158]);
  eq(['', 'abc', '90', '250', '2.5', '1.6.5', '16', null].map(M.parseHeight), [null, null, null, null, null, null, null, null]);
});

test('孕期该长多少：按孕前 BMI 分四类，孕早期 0～2 kg，40 周时到总范围', () => {
  eq(M.gainPlan({ preWeight: null, height: 160 }), null);
  eq(M.gainPlan({ preWeight: 52, height: null }), null);
  eq(M.gainPlan({ preWeight: 52, height: 139 }), { applies: false });
  eq(M.gainPlan({ preWeight: 126, height: 170 }), { applies: false });
  const cat = (kg, cm) => { const p = M.gainPlan({ preWeight: kg, height: cm }); return [p.bmi, p.id]; };
  eq(cat(52, 160), [20.3, 'normal']);
  eq([cat(47.2, 160), cat(47.3, 160)], [[18.4, 'under'], [18.5, 'normal']]);
  eq([cat(61.3, 160), cat(61.4, 160)], [[23.9, 'normal'], [24, 'over']]);
  eq([cat(71.5, 160), cat(71.7, 160)], [[27.9, 'over'], [28, 'obese']]);
  const plan = M.gainPlan({ preWeight: 52, height: 160 });
  eq([plan.name, plan.total, plan.weekly], ['正常体重', [8, 14], [0.26, 0.48]]);
  eq([0, 70, 98].map((d) => M.gainRange(plan, d)), [[0, 2], [0, 2], [0, 2]]);
  eq(M.gainRange(plan, 189), [4, 8]);
  eq([M.gainRange(plan, 280), M.gainRange(plan, 294)], [[8, 14], [8, 14]]);
  // 两头匀速长，每周长的落在标准给的孕中晚期每周范围里
  for (const g of C.WEIGHT_GAIN) {
    const p = { applies: true, ...g };
    const [lo1, hi1] = M.gainRange(p, 98);
    const [lo2, hi2] = M.gainRange(p, 280);
    ok((lo2 - lo1) / 26 >= g.weekly[0] && (hi2 - hi1) / 26 <= g.weekly[1], `${g.id} 每周长的不在标准范围里`);
  }
});

test('体重和推荐范围比：偏快、正常、偏慢；孕前的、没填身高、宝宝出生后都不算', () => {
  const s = M.createState({ dueDate: DUE, preWeight: 52, height: 160 });
  eq(M.gainStatus(s, '2026-10-12'), null);
  M.upsertWeight(s, '2026-04-01', 51.5);
  eq(M.gainStatus(s, '2026-10-12'), null, '孕前称的不算');
  M.upsertWeight(s, '2026-10-12', 56.2);
  const st = M.gainStatus(s, '2026-10-12');
  eq([st.level, st.gain, st.range, st.weeks], ['ok', 4.2, [3.21, 6.81], 24]);
  const levelAt = (kg) => {
    M.upsertWeight(s, '2026-10-12', kg);
    return M.gainStatus(s, '2026-10-12').level;
  };
  eq([levelAt(58.81), levelAt(58.82), levelAt(55.21), levelAt(55.2)], ['ok', 'high', 'ok', 'low'], '正好等于上限、下限还算在范围里，多 / 少 0.01 kg 就不算');
  M.upsertWeight(s, '2026-10-12', 59.5);
  eq(M.gainStatus(s, '2026-10-12').level, 'high');
  M.upsertWeight(s, '2026-10-12', 54.5);
  eq(M.gainStatus(s, '2026-10-12').level, 'low');
  M.upsertWeight(s, '2026-06-01', 51.2);
  eq([M.gainStatus(s, '2026-06-01').level, M.gainStatus(s, '2026-06-01').weeks], ['low', 5], '孕早期比孕前轻了');
  s.profile.height = null;
  eq(M.gainStatus(s, '2026-10-12'), null);
  s.profile.height = 160;
  s.baby = {};
  eq(M.gainStatus(s, '2026-10-12'), null, '宝宝出生后不再比');
});

test('盆底练习：一组的步骤和时长、练到哪一步了，每天几组只留最近 60 天', () => {
  const steps = M.pelvicSteps(5);
  eq([steps.length, steps[0], steps[1].phase, steps[20].part, steps[steps.length - 1].to], [41, { part: 'slow', phase: 'squeeze', rep: 1, from: 0, to: 5 }, 'relax', 'rest', 133]);
  eq(M.pelvicSteps(3).slice(-1)[0].to, 93);
  eq([M.pelvicAt(5, 0).step.phase, M.pelvicAt(5, 4.2).left, M.pelvicAt(5, 5).step.phase, M.pelvicAt(5, 5).step.rep], ['squeeze', 1, 'relax', 1]);
  eq(M.pelvicAt(5, 101).step.part, 'rest');
  const q = M.pelvicAt(5, 103.5);
  eq([q.step.part, q.step.phase, q.step.rep, q.left], ['quick', 'squeeze', 1, 1]);
  eq([M.pelvicAt(5, 132.9).done, M.pelvicAt(5, 133).done], [false, true]);
  const s = M.createState({ dueDate: DUE });
  eq(s.pelvic, { hold: 5, days: {} });
  eq([M.addPelvicSet(s, '2026-10-12'), M.addPelvicSet(s, '2026-10-12')], [1, 2]);
  eq(M.pelvicWeek(s, '2026-10-12').map((d) => d.sets), [0, 0, 0, 0, 0, 0, 2]);
  for (let i = 0; i < 70; i += 1) s.pelvic.days[D.addDays('2026-07-01', i)] = 1;
  M.addPelvicSet(s, '2026-10-12');
  eq([Object.keys(s.pelvic.days).length, s.pelvic.days['2026-10-12'], s.pelvic.days['2026-07-01']], [60, 3, undefined]);
  eq(M.normalize({ ...s, pelvic: { hold: 7, days: { '2026-10-12': 2, bad: 3, '2026-10-11': -1, '2026-10-10': 1.5 } } }).pelvic, { hold: 5, days: { '2026-10-12': 2 } });
  eq(M.normalize({ profile: { dueDate: DUE } }).pelvic, { hold: 5, days: {} }, '老数据没有这一项');
});

test('预产期校验', () => {
  eq(M.dueDateError(DUE, '2026-10-12'), null);
  ok(M.dueDateError('', '2026-10-12'));
  ok(M.dueDateError('2027-09-01', '2026-10-12'), '太远的预产期应该报错');
  ok(M.dueDateError('2026-08-01', '2026-10-12'), '早已过去的预产期应该报错');
  eq(M.dueDateError('2026-10-01', '2026-10-12'), null, '刚过预产期几天是正常的');
});

// ---------- model：产检 ----------

const nt = () => C.defaultCheckups().find((c) => c.id === 'nt');

test('产检状态：建议日期当天 / 之前 / 窗口内 / 窗口后', () => {
  // NT 建议 12 周 = 2026-07-17，窗口到 13⁺⁶ 周 = 2026-07-30
  eq(M.checkupStatus(nt(), DUE, '2026-07-17').kind, 'today');
  const before = M.checkupStatus(nt(), DUE, '2026-07-10');
  eq([before.kind, before.diff, before.booked, before.ga], ['upcoming', 7, false, 84]);
  const open = M.checkupStatus(nt(), DUE, '2026-07-20');
  eq([open.kind, open.daysLeft], ['open', 10]);
  eq(M.checkupStatus(nt(), DUE, '2026-07-30').daysLeft, 0);
  eq(M.checkupStatus(nt(), DUE, '2026-07-31').kind, 'past');
});

test('产检表单：保存前就按读出来时的长度截断，校验和提示在核心里', () => {
  const long = (n) => '产'.repeat(n);
  const f = M.checkupFields({ title: ` ${long(50)} `, date: '2026-11-01', time: '25:00', items: [long(90), '', ...Array.from({ length: 25 }, (_, i) => `项${i}`)].join('\n'), prep: long(250) });
  eq([f.title.length, f.time, f.items.length, f.items[0].length, f.prep.length], [40, '', 20, 80, 200], '名字 40、每项 80、最多 20 项、准备 200，时间不对当没填');
  const s = M.createState({ dueDate: DUE });
  const ck = M.addCheckup(s, f);
  const back = M.normalize(JSON.parse(JSON.stringify(s))).checkups.find((c) => c.id === ck.id);
  eq([back.title, back.items, back.prep], [ck.title, ck.items, ck.prep], '存下去的和读回来的一样');
  eq([zh(M.checkupError(M.checkupFields({ title: ' ' }), false)), zh(M.checkupError(M.checkupFields({ title: 'a', date: '2026-13-01' }), false)),
    zh(M.checkupError(M.checkupFields({ title: 'a' }), false)), M.checkupError(M.checkupFields({ title: 'a' }), true)],
  ['给这次产检起个名字吧', '日期格式不对，重新选一下', '选一个日期吧', null], '没名字、日期不对、自己加的没日期；模板里的可以不填日期');
});

test('产检状态：约好的日期过了就是已过，完成优先', () => {
  const ck = { ...nt(), date: '2026-07-22' };
  eq(M.checkupStatus(ck, DUE, '2026-07-25').kind, 'past');
  eq(M.checkupStatus(ck, DUE, '2026-07-22').kind, 'today');
  eq(M.checkupStatus({ ...ck, done: true }, DUE, '2026-07-22').kind, 'done');
});

test('产检日程按日期排序，自己加的会插进对应位置', () => {
  const s = M.createState({ dueDate: DUE });
  M.addCheckup(s, { title: '复查血常规', date: '2026-08-20', items: [] });
  const rows = M.scheduleRows(s, '2026-07-01');
  const dates = rows.map((r) => r.status.date);
  eq(dates, dates.slice().sort());
  const i = rows.findIndex((r) => r.ck.title === '复查血常规');
  ok(rows[i - 1].status.date <= '2026-08-20' && rows[i + 1].status.date >= '2026-08-20');
});

test('下一次产检：窗口期内还没约的排最前', () => {
  const s = M.createState({ dueDate: DUE });
  s.checkups.filter((c) => c.target < 84).forEach((c) => { c.done = true; });
  eq(M.nextCheckup(M.scheduleRows(s, '2026-07-20')).ck.id, 'nt');
  M.updateCheckup(s, 'nt', { done: true });
  eq(M.nextCheckup(M.scheduleRows(s, '2026-07-20')).ck.id, 'screening');
  s.checkups.forEach((c) => { c.done = true; });
  eq(M.nextCheckup(M.scheduleRows(s, '2026-07-20')), null);
});

test('导出到日历的产检：还没做、还来得及的；建议日子过了但窗口还开着的放在今天', () => {
  const s = M.createState({ dueDate: DUE });
  s.checkups.filter((c) => c.target < 84).forEach((c) => { c.done = true; });
  M.addCheckup(s, { title: '复查血常规', date: '2026-07-01', items: [] });
  const today = '2026-07-20';
  eq(M.checkupStatus(s.checkups.find((c) => c.id === 'nt'), DUE, today).kind, 'open', '前提：NT 的建议日子过了，窗口还开着');
  const rows = M.calendarRows(s, today);
  const nt = rows.find((r) => r.ck.id === 'nt');
  ok(nt && nt.status.date === today && nt.status.ga === D.diffDays(D.lmpFromDue(DUE), today), 'NT 导出了，放在今天，孕周按今天算');
  ok(rows.every((r) => !r.ck.done && r.ck.title !== '复查血常规'), '做过的、约好的日子已经过了的不导出');
  eq(rows.length, M.scheduleRows(s, today).filter((r) => ['today', 'open', 'upcoming'].includes(r.status.kind)).length, '其余还没到的都导出');
  const ev = Cal.checkupEvent(nt.ck, nt.status);
  ok(ev.date === today, '日历事件的日子是今天');
  ok(/建议的日子已经过了，窗口期还剩 \d+ 天，尽快约上/.test(ev.description) && !/按孕周推算的建议日期/.test(ev.description), `说明里说清楚建议的日子过了：${ev.description}`);
  const later = rows.find((r) => r.status.kind === 'upcoming' && !r.status.booked);
  ok(/按孕周推算的建议日期/.test(Cal.checkupEvent(later.ck, later.status).description), '还没到的照旧写建议日期');
});

test('过了的产检一键标完成：在核心里做，返回标了哪几次好撤销', () => {
  const s = M.createState({ dueDate: DUE });
  const marked = M.markPastCheckups(s, '2026-10-12');
  eq(marked.map((c) => c.id), ['early-us', 'booking', 'nt', 'screening']);
  ok(marked.every((c) => c.done) && !s.checkups.find((c) => c.id === 'anomaly').done, '窗口还开着的不动');
});

test('页面提醒只包含今天和明天、没完成的产检', () => {
  const s = M.createState({ dueDate: DUE });
  M.updateCheckup(s, 'ogtt', { date: '2026-10-13' });
  M.updateCheckup(s, 'anomaly', { date: '2026-10-12' });
  const ids = M.reminders(M.scheduleRows(s, '2026-10-12')).map((r) => r.ck.id);
  eq(ids, ['anomaly', 'ogtt']);
  M.updateCheckup(s, 'anomaly', { done: true });
  eq(M.reminders(M.scheduleRows(s, '2026-10-12')).map((r) => r.ck.id), ['ogtt']);
});

test('系统通知：前一天 18 点后、当天 7 点后各一次，不重复', () => {
  const s = M.createState({ dueDate: DUE });
  M.updateCheckup(s, 'ogtt', { date: '2026-10-13', time: '08:30' });
  eq(M.pendingNotifications(s, '2026-10-12', 17), []);
  const eve = M.pendingNotifications(s, '2026-10-12', 18);
  eq(eve.map((n) => n.key), ['ogtt@2026-10-13#eve']);
  ok(eve[0].title === '明天产检：糖耐量 OGTT' && eve[0].body.startsWith('08:30 · 前一晚'));
  M.markNotified(s, eve.map((n) => n.key), '2026-10-12');
  eq(M.pendingNotifications(s, '2026-10-12', 21), []);
  eq(M.pendingNotifications(s, '2026-10-13', 6), []);
  eq(M.pendingNotifications(s, '2026-10-13', 7).map((n) => n.key), ['ogtt@2026-10-13#day']);
  M.updateCheckup(s, 'ogtt', { date: '2026-10-20' });
  eq(M.pendingNotifications(s, '2026-10-19', 19).map((n) => n.key), ['ogtt@2026-10-20#eve'], '改期后应重新提醒');
});

test('通知记录会清理 60 天前的', () => {
  const s = M.createState({ dueDate: DUE });
  s.notified = { old: '2026-07-01', recent: '2026-10-01' };
  M.markNotified(s, ['new'], '2026-10-12');
  eq(Object.keys(s.notified).sort(), ['new', 'recent']);
});

test('删除与恢复默认产检', () => {
  const s = M.createState({ dueDate: DUE });
  const custom = M.addCheckup(s, { title: '牙科检查', date: '2026-11-01' });
  eq(M.removeCheckup(s, 'nt').index, 2);
  eq(M.removeCheckup(s, 'nt'), null);
  M.updateCheckup(s, 'ogtt', { done: true, date: '2026-10-13' });
  M.resetCheckups(s);
  const ogtt = s.checkups.find((c) => c.id === 'ogtt');
  ok(s.checkups.some((c) => c.id === 'nt'), 'NT 应该恢复');
  ok(s.checkups.some((c) => c.id === custom.id), '自己加的应保留');
  eq([ogtt.done, ogtt.date], [false, null]);
});

// ---------- model：待产包 ----------

test('待产包：打勾、添加、删除和统计', () => {
  const s = M.createState({ dueDate: DUE });
  const total = C.defaultBag().length;
  eq(M.bagSummary(s), { total, done: 0, left: total });
  eq(M.toggleBagItem(s, 'id-cards').done, true);
  eq(M.toggleBagItem(s, 'nope'), null);
  const mine = M.addBagItem(s, 'mom', '吸奶器');
  ok(mine.custom && /^b-/.test(mine.id) && !mine.done);
  const mom = M.bagGroups(s).find((g) => g.id === 'mom');
  eq(mom.items[mom.items.length - 1].name, '吸奶器', '新加的排在分类最后');
  eq(M.bagGroups(s).find((g) => g.id === 'docs').done, 1);
  eq(M.bagSummary(s), { total: total + 1, done: 1, left: total });
  eq(M.addBagItem(s, '不存在的分类', '充电宝').group, 'misc');
  eq(M.removeBagItem(s, mine.id).item.name, '吸奶器');
  eq(M.removeBagItem(s, mine.id), null);
});

test('待产包：空分类也保留，方便往里加', () => {
  const s = M.createState({ dueDate: DUE });
  s.bag = s.bag.filter((b) => b.group !== 'docs');
  const docs = M.bagGroups(s).find((g) => g.id === 'docs');
  eq([docs.items.length, docs.done], [0, 0]);
  eq(M.bagGroups(s).map((g) => g.id), C.BAG_GROUPS.map((g) => g.id));
});

test('待产包：新物品名不能为空、不能重复', () => {
  const s = M.createState({ dueDate: DUE });
  eq(zh(M.bagItemError(s, '')), '先写上要带什么');
  eq(zh(M.bagItemError(s, '保温杯')), '「保温杯」已经在清单里了');
  eq(M.bagItemError(s, '吸奶器'), null);
});

test('待产包：恢复默认找回删掉的、清掉勾选，自己加的保持原样', () => {
  const s = M.createState({ dueDate: DUE });
  M.toggleBagItem(s, 'diapers');
  M.removeBagItem(s, 'car-seat');
  const mine = M.addBagItem(s, 'misc', '充电宝');
  M.toggleBagItem(s, mine.id);
  M.resetBag(s);
  ok(s.bag.some((b) => b.id === 'car-seat'), '删掉的应该找回来');
  eq(s.bag.find((b) => b.id === 'diapers').done, false);
  eq(s.bag.find((b) => b.id === mine.id).done, true);
  eq(s.bag.length, C.defaultBag().length + 1);
});

// ---------- model：用药与补剂 ----------

const med = (over = {}) => ({ name: '叶酸', kind: 'supplement', dose: '每天 1 片', start: '2026-02-01', end: null, note: '', ...over });

test('用药表单校验', () => {
  const today = '2026-10-12';
  eq(M.medError(med(), today), null);
  ok(/名字/.test(zh(M.medError(med({ name: '  ' }), today))));
  ok(/开始日期/.test(zh(M.medError(med({ start: '' }), today))));
  ok(/晚于今天/.test(zh(M.medError(med({ start: '2026-10-13' }), today))));
  ok(/早于开始/.test(zh(M.medError(med({ end: '2026-01-01' }), today))));
  eq(M.medError(med({ end: '2026-12-01' }), today), null, '计划以后停是可以的');
});

test('用药记录：按开始日期排，算出孕龄范围、天数和经过的阶段', () => {
  // 末次月经 2026-04-24，今天 2026-10-12 是第 171 天
  const s = M.createState({ dueDate: DUE });
  M.addMed(s, med({ name: '钙片', start: '2026-09-11' }));
  M.addMed(s, med({ start: '2026-02-01', end: '2026-07-17' }));
  M.addMed(s, med({ name: '黄体酮', kind: 'medicine', start: '2026-05-28', end: '2026-07-03' }));
  M.addMed(s, med({ name: '铁剂', start: '2026-10-01', end: '2026-11-30' }));
  const rows = M.medRows(s, '2026-10-12');
  eq(rows.map((r) => r.med.name), ['叶酸', '黄体酮', '钙片', '铁剂']);
  const [folic, prog, calcium, iron] = rows;
  eq([folic.startGA, folic.untilGA, folic.ongoing, folic.days, folic.stages], [-82, 84, false, 167, ['pre', 't1']]);
  eq(prog.stages, ['t1']);
  eq([calcium.ongoing, calcium.untilGA, calcium.endGA, calcium.days, calcium.stages], [true, 171, null, 32, ['t2']]);
  eq([iron.ongoing, iron.untilGA, iron.endGA], [true, 171, 220], '计划以后停的只算到今天');
  M.stopMed(s, calcium.med.id, '2026-10-12');
  const stopped = M.medRows(s, '2026-10-12')[2];
  eq([stopped.ongoing, stopped.untilGA, stopped.days], [false, 171, 32], '今天停的不算在吃');
});

test('用药时间轴：往前画到最早的开始（最多孕前 16 周），往后 40–44 周', () => {
  const s = M.createState({ dueDate: DUE });
  const tl = () => M.medTimeline(M.medRows(s, '2026-10-12'), 171);
  eq(tl(), { from: 0, to: 280 });
  M.addMed(s, med({ start: '2026-02-01', end: '2026-07-17' }));
  eq(tl(), { from: -82, to: 280 });
  M.addMed(s, med({ name: '很早', start: '2025-06-01', end: '2025-07-01' }));
  eq(tl().from, -112);
  M.addMed(s, med({ name: '吃到产后', start: '2026-10-01', end: '2027-03-01' }));
  eq(tl().to, 308);
});

test('用药：添加时整理文字，修改、记为停了、删除', () => {
  const s = M.createState({ dueDate: DUE });
  const m = M.addMed(s, med({ name: '  复合维生素  ', note: '长'.repeat(200) }));
  ok(/^m-/.test(m.id));
  eq([m.name, m.note.length, m.end], ['复合维生素', 120, null]);
  M.updateMed(s, m.id, med({ name: '复合维生素', kind: 'medicine', end: '' }));
  eq([s.meds[0].kind, s.meds[0].end], ['medicine', null]);
  const stopped = M.stopMed(s, m.id, '2026-10-12');
  eq([stopped.previous, s.meds[0].end], [null, '2026-10-12']);
  eq(M.stopMed(s, 'nope', '2026-10-12'), null);
  eq(M.removeMed(s, m.id).index, 0);
  eq(M.removeMed(s, m.id), null);
});

// ---------- model：数胎动 ----------

const MIN = 60000;
const T0 = Date.UTC(2026, 9, 12, 12, 0);
const at = (m) => T0 + m * MIN;
const kickSession = (id, startMin, tapMins, endMin = null) =>
  ({ id, start: at(startMin), end: endMin == null ? null : at(endMin), taps: tapMins.map((m) => at(m)) });
const everySix = (from) => [0, 6, 12, 18, 24, 30, 36, 42, 48, 54].map((m) => from + m);

test('胎动：5 分钟内连续的只算 1 次', () => {
  eq(M.countedKicks([0, 1, 4.9, 5, 11, 12].map(at)).map((t) => (t - T0) / MIN), [0, 5, 11]);
  eq(M.countedKicks([]), []);
});

test('屏幕常亮：数胎动、宫缩进行中、宫缩计时页上两次之间不超过 20 分钟', () => {
  const s = M.createState({ dueDate: DUE });
  eq(M.keepScreenOn(s, at(0), true), false, '什么都没在计');
  M.startKicks(s, at(0));
  eq([M.keepScreenOn(s, at(30), false), M.keepScreenOn(s, at(60), false)], [true, false], '数胎动的 1 小时内');
  M.toggleContraction(s, at(100));
  eq(M.keepScreenOn(s, at(140), false), true, '宫缩还没点结束，在哪一页都亮着');
  M.toggleContraction(s, at(101));
  eq([M.keepScreenOn(s, at(119), true), M.keepScreenOn(s, at(120), true), M.keepScreenOn(s, at(110), false)], [true, false, false], '两次之间');
});

test('胎动：开始、点「动了」、满 1 小时自动结束', () => {
  const s = M.createState({ dueDate: DUE });
  eq(M.tapKick(s, at(0)), null, '没开始时点了不算');
  const k = M.startKicks(s, at(0));
  eq(M.startKicks(s, at(3)), k, '数着的时候再点开始还是这一次');
  eq([M.tapKick(s, at(1)).counted, M.tapKick(s, at(2)).counted, M.tapKick(s, at(7)).counted], [true, false, true]);
  eq(M.activeKicks(s, at(59.9)), k);
  eq(M.activeKicks(s, at(60)), null);
  eq(M.tapKick(s, at(61)), null, '过了 1 小时点了不算');
  eq(M.settleKicks(s, at(61)), k);
  eq([k.end, M.settleKicks(s, at(62))], [at(60), null]);
  const next = M.startKicks(s, at(90));
  ok(next !== k && s.kicks.length === 2);
  eq(M.endKicks(s, at(100)).end, at(100));
  eq(M.activeKicks(s, at(101)), null);
});

test('胎动：每次的结论，和最近几次的平均比', () => {
  const s = M.createState({ dueDate: DUE });
  s.kicks = [
    kickSession('a', 0, everySix(0), 60),
    kickSession('b', 120, everySix(120), 180),
    kickSession('c', 240, everySix(240), 300),
    kickSession('d', 360, [360, 370, 380, 390], 420),
    kickSession('e', 480, [480, 490], 540),
    kickSession('f', 600, [600], 620),
    kickSession('g', 700, [700, 706, 712], 720),
    kickSession('h', 800, [801]),
  ];
  const rows = M.kickReview(s, at(810));
  eq(rows.map((r) => r.session.id).join(''), 'hgfedcba', '新的在前');
  eq(rows.map((r) => r.verdict), [null, 'ok', 'short', 'low', 'drop', 'ok', 'ok', 'ok']);
  const d = rows[4];
  eq([d.count, d.baseline, d.full, d.minutes], [4, 10, true, 60]);
  eq([rows[2].minutes, rows[2].full], [20, false]);
  eq([rows[0].running, rows[0].count, rows[0].minutes], [true, 1, 10]);
  eq(rows[0].date, D.localISO(new Date(at(800))));
});

// ---------- model：宫缩计时 ----------

const contraction = (id, startMin, seconds) => ({ id, start: at(startMin), end: seconds == null ? null : at(startMin) + seconds * 1000 });

test('宫缩：点一下开始、再点一下结束，开始新的时清掉 7 天前的', () => {
  const s = M.createState({ dueDate: DUE });
  s.contractions = [contraction('old', -8 * 24 * 60, 50)];
  const first = M.toggleContraction(s, at(0));
  ok(first.started && M.activeContraction(s) === first.contraction);
  eq(s.contractions.map((c) => c.id), [first.contraction.id], '7 天前的清掉了');
  const second = M.toggleContraction(s, at(0) + 50000);
  ok(!second.started && second.contraction === first.contraction);
  eq([first.contraction.end - first.contraction.start, M.activeContraction(s)], [50000, null]);
  eq(M.removeContraction(s, first.contraction.id).index, 0);
  eq(M.removeContraction(s, 'nope'), null);
});

test('宫缩：列表算出持续多久、隔了多久', () => {
  const s = M.createState({ dueDate: DUE });
  s.contractions = [contraction('a', 0, 40), contraction('b', 7, 55), contraction('c', 13)];
  const rows = M.contractionRows(s, at(14));
  eq(rows.map((r) => [r.contraction.id, r.duration, r.interval]), [['c', null, 6 * MIN], ['b', 55000, 7 * MIN], ['a', 40000, null]]);
  eq(M.contractionRows(s, at(14), 10 * MIN).length, 2, '只看最近一段时间');
});

test('宫缩：判断规律程度（5-1-1）', () => {
  const s = M.createState({ dueDate: DUE });
  const series = (every, seconds, n) => Array.from({ length: n }, (_, i) => contraction(`q${i}`, i * every, seconds));
  const stats = (now) => M.contractionStats(s, now);

  s.contractions = series(5, 60, 13);
  const go = stats(at(60) + 61000);
  eq([go.count, go.avgInterval, go.avgDuration, go.level], [12, 5, 60, 'go']);

  s.contractions = series(5, 60, 6);
  eq(stats(at(26)).level, 'watch', '才持续了 25 分钟，还不算 5-1-1');
  s.contractions = series(8, 40, 6);
  eq(stats(at(41)).level, 'watch');
  s.contractions = series(15, 40, 4);
  eq([stats(at(46)).avgInterval, stats(at(46)).level], [15, 'early']);
  s.contractions = series(5, 60, 1);
  eq(stats(at(2)).level, 'none');
  s.contractions = [contraction('a', 0, 50), contraction('b', 5, 600), contraction('c', 10, 50)];
  eq(stats(at(11)).count, 2, '超过 5 分钟的多半是忘了点结束，不算');
});

test('数胎动的边界：正好 3 次算正常，满 59 分钟算数满了，5 分钟内的算 1 次；基线要 3 次满的，正好一半不算减少', () => {
  const MIN = 60000;
  const t0 = Date.UTC(2026, 9, 1, 12);
  let n = 0;
  // 一次数胎动：第 day 天开始，数了 minutes 分钟，taps 是第几分钟点的
  const session = (day, minutes, taps) => ({ id: `k${n += 1}`, start: t0 + day * 86400000, end: t0 + day * 86400000 + minutes * MIN, taps: taps.map((m) => t0 + day * 86400000 + m * MIN) });
  const review = (kicks) => M.kickReview({ ...M.createState({ dueDate: DUE }), kicks }, t0 + 30 * 86400000).reverse();
  const at = (k) => Array.from({ length: k }, (_, i) => i * 6);
  let r = review([session(0, 60, at(3)), session(1, 60, at(2))]);
  eq(r.map((x) => [x.count, x.verdict]), [[3, 'ok'], [2, 'low']], '满 1 小时：正好 3 次正常，2 次偏少');
  r = review([session(0, 59, at(2)), session(1, 58.99, at(2))]);
  eq(r.map((x) => [x.full, x.verdict]), [[true, 'low'], [false, 'short']], '数够 59 分钟算数满了，再少一点算没数满');
  r = review([session(0, 60, [0, 4.99, 10, 20]), session(1, 60, [0, 5, 10])]);
  eq(r.map((x) => x.count), [3, 3], '离上一次不到 5 分钟的不算新的一次，正好 5 分钟算');
  const tens = (from, k) => Array.from({ length: k }, (_, i) => session(from + i, 60, at(10)));
  r = review([...tens(0, 2), session(2, 60, at(4))]);
  eq([r[2].baseline, r[2].verdict], [null, 'ok'], '只有 2 次满的：还没有基线，4 次算正常');
  r = review([...tens(0, 3), session(3, 60, at(4))]);
  eq([r[3].baseline, r[3].verdict], [10, 'drop'], '3 次满的就有基线 10：4 次比一半少，算明显减少');
  r = review([...tens(0, 3), session(3, 60, at(5))]);
  eq([r[3].baseline, r[3].verdict], [10, 'ok'], '正好是基线的一半（5 次）不算减少');
});

test('宫缩 5-1-1 的边界：持续 45 分钟、平均间隔 5.5 分钟、平均 45 秒都正好算；超过 5 分钟的不算', () => {
  const t0 = Date.UTC(2026, 9, 12, 10);
  // count 次，每次隔 gapMin 分钟、持续 sec 秒；看最后一次结束时的统计
  const series = (count, gapMin, sec) => {
    const contractions = Array.from({ length: count }, (_, i) => ({ id: `q${i}`, start: t0 + i * gapMin * 60000, end: t0 + i * gapMin * 60000 + sec * 1000 }));
    const last = contractions[contractions.length - 1];
    return M.contractionStats({ ...M.createState({ dueDate: DUE }), contractions }, last.end);
  };
  eq([series(10, 5, 45).level, series(10, 5, 44).level], ['go', 'watch'], '平均 45 秒算，44 秒不算');
  eq([series(10, 5.5, 50).avgInterval, series(10, 5.5, 50).level, series(10, 5.6, 50).level], [5.5, 'go', 'watch'], '平均间隔 5.5 分钟算，5.6 不算');
  eq([series(10, 5, 50).level, series(9, 5.5, 50).level], ['go', 'watch'], '从第一次到最后一次满 45 分钟才算：10 次隔 5 分钟正好 45 分钟，9 次隔 5.5 分钟只有 44 分钟');
  const s = M.createState({ dueDate: DUE });
  s.contractions = [{ id: 'a', start: t0, end: t0 + 300000 }, { id: 'b', start: t0 + 600000, end: t0 + 900001 }];
  eq(M.contractionStats(s, t0 + 1000000).count, 1, '正好 5 分钟的还算，再长一点多半是忘了点结束');
});

// ---------- model：血压 ----------

const bp = (over = {}) => ({ date: '2026-10-12', time: '08:30', sys: '118', dia: '76', pulse: '', note: '', ...over });

test('血压：表单校验', () => {
  const today = '2026-10-12';
  eq(M.bpError(bp(), today), null);
  eq(zh(M.bpError(bp({ sys: '' }), today)), '高压（收缩压）填 60–250 之间的整数');
  ok(/高压/.test(zh(M.bpError(bp({ sys: '118.5' }), today))), '要整数');
  eq(zh(M.bpError(bp({ dia: '20' }), today)), '低压（舒张压）填 30–150 之间的整数');
  ok(/填反/.test(zh(M.bpError(bp({ sys: '70', dia: '110' }), today))));
  eq(zh(M.bpError(bp({ pulse: '300' }), today)), '心率填 30–220 之间的整数，不知道可以空着');
  ok(/晚于今天/.test(zh(M.bpError(bp({ date: '2026-10-13' }), today))));
});

test('血压分级的边界：正好 140/90 算高，160/110 算很高，90/60 不算低', () => {
  const lv = (sys, dia) => M.bpLevel({ sys, dia });
  eq([lv(139, 89), lv(140, 70), lv(120, 90)], ['ok', 'high', 'high'], '高：收缩压 ≥140 或舒张压 ≥90');
  eq([lv(159, 109), lv(160, 70), lv(120, 110)], ['high', 'severe', 'severe'], '很高：收缩压 ≥160 或舒张压 ≥110');
  eq([lv(90, 60), lv(89, 70), lv(110, 59)], ['ok', 'low', 'low'], '低：收缩压 <90 或舒张压 <60，正好 90/60 不算');
  eq([lv(165, 55), lv(85, 95)], ['severe', 'high'], '一高一低时按高的算');
});

test('血压：按日期时间排，分级，最近 7 天汇总', () => {
  const s = M.createState({ dueDate: DUE });
  const a = M.addBp(s, bp({ date: '2026-10-12', time: '20:00', sys: '142', dia: '88' }));
  M.addBp(s, bp({ date: '2026-10-12', time: '08:00' }));
  M.addBp(s, bp({ date: '2026-10-01', time: '', sys: '165', dia: '100' }));
  M.addBp(s, bp({ date: '2026-10-08', sys: '85', dia: '55', pulse: '72' }));
  eq(s.bp.map((r) => `${r.date} ${r.time}`), ['2026-10-01 ', '2026-10-08 08:30', '2026-10-12 08:00', '2026-10-12 20:00']);
  eq([a.sys, a.dia, a.pulse], [142, 88, null]);
  eq(s.bp.map(M.bpLevel), ['severe', 'low', 'ok', 'high']);
  eq(M.bpLevel({ sys: 130, dia: 90 }), 'high', '低压到 90 也算高');
  const sum = M.bpSummary(s, '2026-10-12');
  eq([sum.count, sum.high, sum.todayCount, sum.latest.time], [3, 1, 2, '20:00']);
  eq(M.removeBp(s, a.id).index, 3);
  eq(M.removeBp(s, a.id), null);
});

// ---------- model：血糖 ----------

test('血糖：目标值和分级（餐后 1 小时 / 2 小时）', () => {
  eq([M.glucoseTarget('fasting', 2), M.glucoseTarget('lunch', 2), M.glucoseTarget('lunch', 1), M.glucoseTarget('night', 1)], [5.3, 6.7, 7.8, 6.7]);
  eq([M.glucoseLevel(5.2, 'fasting', 2), M.glucoseLevel(5.3, 'fasting', 2)], ['ok', 'high'], '目标是小于 5.3：等于也算偏高');
  eq([M.glucoseLevel(7.7, 'lunch', 1), M.glucoseLevel(7.8, 'lunch', 1), M.glucoseLevel(6.6, 'lunch', 2), M.glucoseLevel(6.7, 'night', 2)], ['ok', 'high', 'ok', 'high'], '餐后、睡前也一样');
  eq(M.glucoseLevel(7.2, 'dinner', 2), 'high');
  eq(M.glucoseLevel(7.2, 'dinner', 1), 'ok');
  eq(M.glucoseLevel(3.2, 'breakfast', 2), 'low');
  eq([M.parseGlucose('5,6'), M.parseGlucose(' 6.25 '), M.parseGlucose('0.5'), M.parseGlucose('abc'), M.parseGlucose('40')], [5.6, 6.3, null, null, null]);
});

test('血糖的边界：低于 3.3 才算低，能填 1–33.3，按一位小数取整', () => {
  eq([M.glucoseLevel(3.3, 'fasting', 2), M.glucoseLevel(3.29, 'fasting', 2), M.glucoseLevel(3.3, 'lunch', 1)], ['ok', 'low', 'ok'], '正好 3.3 不算低');
  eq([M.parseGlucose('1'), M.parseGlucose('0.9'), M.parseGlucose('33.3'), M.parseGlucose('33.4')], [1, null, 33.3, null], '范围两端：1 和 33.3 都能填');
  eq([M.parseGlucose('5.65'), M.parseGlucose('5.64'), M.parseGlucose('5，6'), M.parseGlucose('05.6')], [5.7, 5.6, 5.6, 5.6], '两位小数四舍五入到一位；中文逗号当小数点');
  eq([M.parseGlucose('5.'), M.parseGlucose('.5'), M.parseGlucose('5.678')], [null, null, null], '小数点前后要有数字，最多两位小数');
  eq(zh(M.glucoseError({ date: '2026-10-12', slot: 'lunch', value: '0.9' }, '2026-10-12')), '血糖填 1–33.3 之间的数，单位是 mmol/L，例如 5.2', '超出范围有提示');
});

test('血糖：同一天同一时间点只留一条，按天汇总', () => {
  const s = M.createState({ dueDate: DUE });
  const g = (date, slot, value) => ({ date, slot, value });
  eq(M.glucoseError(g('2026-10-12', 'lunch', '6.1'), '2026-10-12'), null);
  eq(zh(M.glucoseError(g('2026-10-12', 'lunch', '110'), '2026-10-12')), '血糖填 1–33.3 之间的数，单位是 mmol/L，例如 5.2');
  ok(/什么时候/.test(zh(M.glucoseError(g('2026-10-12', 'brunch', '6'), '2026-10-12'))));
  eq(M.setGlucose(s, g('2026-10-12', 'lunch', '6.1')), null);
  M.setGlucose(s, g('2026-10-12', 'fasting', '5.6'));
  M.setGlucose(s, g('2026-10-11', 'night', '3.1'));
  eq(M.setGlucose(s, g('2026-10-12', 'lunch', '7.0')), { date: '2026-10-12', slot: 'lunch', value: 6.1 }, '返回被替换的');
  eq(s.glucose.map((x) => `${x.date}/${x.slot}`), ['2026-10-11/night', '2026-10-12/fasting', '2026-10-12/lunch']);
  eq(M.glucoseDays(s), [{ date: '2026-10-12', values: { fasting: 5.6, lunch: 7 } }, { date: '2026-10-11', values: { night: 3.1 } }]);
  const sum = M.glucoseSummary(s, '2026-10-12');
  eq([sum.count, sum.high, sum.low, sum.today.length], [3, 2, 1, 2]);
  s.prefs.glucoseAfter = 1;
  eq(M.glucoseSummary(s, '2026-10-12').high, 1, '改成餐后 1 小时，7.0 就不算高了');
  eq(M.removeGlucose(s, '2026-10-11', 'night').value, 3.1);
  eq(M.removeGlucose(s, '2026-10-11', 'night'), null);
});

// ---------- model：B 超 ----------

test('B 超：校验、取整、标出超出一般范围的', () => {
  const today = '2026-10-12';
  const f = (values, over = {}) => ({ date: '2026-09-25', values, placenta: '', note: '', ...over });
  eq(M.usError(f({ bpd: '48.26', fl: '35' }), today), null);
  ok(/至少/.test(zh(M.usError(f({ bpd: '' }), today))));
  ok(/^双顶径填 \d+–\d+ mm 之间的数，看看单位对不对$/.test(zh(M.usError(f({ bpd: '4.8' }), today))), '可能把厘米当成了毫米');
  ok(/晚于今天/.test(zh(M.usError(f({ bpd: '48' }, { date: '2026-10-13' }), today))));
  eq(M.usError(f({}, { note: '只看了胎位' }), today), null, '只写备注也行');
  const s = M.createState({ dueDate: DUE });
  const a = M.addUltrasound(s, f({ bpd: '48.26', fl: '35', efw: '412.6', afi: ' 4,5 ' }));
  eq(a.values, { bpd: 48.3, fl: 35, afi: 4.5, efw: 413 });
  eq([M.usFlag('afi', 4.5), M.usFlag('afi', 12), M.usFlag('afi', 25), M.usFlag('fhr', 170), M.usFlag('dvp', 1.5), M.usFlag('bpd', 1)], ['low', null, 'high', 'high', 'low', null]);
  eq([M.usFlag('afi', 5), M.usFlag('afi', 5.1), M.usFlag('dvp', 2), M.usFlag('dvp', 2.1), M.usFlag('dvp', 8)], ['low', null, 'low', null, 'high'], '羊水正好 5、2 也算偏少');
  eq([109, 110, 160, 161].map((v) => M.usFlag('fhr', v)), ['low', null, null, 'high'], '胎心 110–160 次/分都正常，两端不算异常');
  const b = M.addUltrasound(s, f({ crl: '45' }, { date: '2026-07-17' }));
  const rows = M.ultrasoundRows(s);
  eq(rows.map((r) => [r.record.id, r.ga, r.prev && r.prev.id]), [[a.id, 154, b.id], [b.id, 84, null]]);
  M.updateUltrasound(s, b.id, f({ crl: '46' }, { date: '2026-10-01' }));
  eq(s.ultrasounds.map((u) => u.id), [a.id, b.id], '改了日期重新排');
  eq(M.removeUltrasound(s, a.id).index, 0);
});

test('B 超：胎盘方位、厚度、成熟度', () => {
  const today = '2026-10-12';
  const f = (over) => ({ date: '2026-09-25', values: {}, placenta: '', note: '', ...over });
  eq(M.usError(f({ placentaMm: '15' }), today), null, '只填胎盘厚度也行');
  eq(M.usError(f({ placentaGrade: '0' }), today), null, '只选成熟度也行');
  eq(zh(M.usError(f({ placentaMm: '1.5' }), today)), '胎盘厚度填 5–80 mm 之间的数，看看单位对不对');
  const s = M.createState({ dueDate: DUE });
  const a = M.addUltrasound(s, f({ placenta: '前壁', placentaMm: ' 15 ', placentaGrade: '0', values: { bpd: '48' } }));
  eq([a.placenta, a.placentaMm, a.placentaGrade], ['前壁', 15, '0']);
  eq(Object.keys(M.addUltrasound(s, f({ placenta: '后壁', placentaGrade: 'IV' }))), ['id', 'date', 'values', 'placenta', 'note'], '没填的不留字段，以前的记录签名不变');
  const b = M.updateUltrasound(s, a.id, f({ placenta: '前壁', values: { bpd: '48' } }));
  ok(!('placentaMm' in b) && !('placentaGrade' in b) && s.ultrasounds.includes(b), '清空了就不留旧值');
  eq(M.normalize(JSON.parse(JSON.stringify(s))).ultrasounds, s.ultrasounds, '存取一圈不变');
});

// ---------- content：妈妈这周 ----------

test('妈妈这周：每个孕周都有内容', () => {
  for (let w = 0; w <= 44; w += 1) {
    const m = C.momAt(w);
    ok(m.body && m.care, `第 ${w} 周没有内容`);
  }
  ok(/孕吐/.test(C.momAt(7).body) && /胎动/.test(C.momAt(18).body) && /见红/.test(C.momAt(39).body));
  ok(/3 次以上/.test(C.tipAt(29)), '数胎动的说法和小工具一致');
});

// ---------- content：能不能吃 ----------

test('能不能吃：按名称和别名搜索，按级别筛选', () => {
  eq(C.searchFoods('螃蟹').map((f) => [f.name, f.level]), [['螃蟹', 'ok']]);
  ok(C.searchFoods('刺身').some((f) => f.name === '生鱼片'), '别名也能搜到');
  ok(C.searchFoods('  咖啡 ').length === 1, '前后空格不影响');
  eq(C.searchFoods('', 'all').length, C.FOODS.length);
  const no = C.searchFoods('', 'no');
  ok(no.length > 5 && no.every((f) => f.level === 'no'));
  eq(C.searchFoods('不存在的东西'), []);
});

test('能不能吃：每条数据都完整，名字不重复', () => {
  const levels = C.FOOD_LEVELS.map((l) => l.id);
  const groups = C.FOOD_GROUPS.map((g) => g.id);
  for (const f of C.FOODS) {
    ok(levels.includes(f.level) && groups.includes(f.group), `${f.name} 的分类或级别不对`);
    ok(f.name && f.note.length >= 6, `${f.name} 缺说明`);
  }
  eq(new Set(C.FOODS.map((f) => f.name)).size, C.FOODS.length);
  ok(groups.every((g) => C.FOODS.some((f) => f.group === g)), '每个分类都有内容');
});

// ---------- model：数据校验 ----------

test('normalize：新建的数据存取一圈不变', () => {
  const s = M.createState({ dueDate: DUE, preWeight: 52, nickname: '豆豆' });
  M.upsertWeight(s, '2026-10-12', 56.2);
  M.addCheckup(s, { title: '复查', date: '2026-11-01', time: '09:00', items: ['血常规'], prep: '空腹' });
  M.toggleBagItem(s, 'id-cards');
  M.addBagItem(s, 'baby', '口水巾');
  M.addMed(s, med({ end: '2026-07-17', note: '医生开的' }));
  M.addMed(s, med({ name: '黄体酮', kind: 'medicine', start: '2026-05-28' }));
  s.kicks = [kickSession('k1', 0, [1, 2, 9], 60), kickSession('k2', 120, [121])];
  s.contractions = [contraction('q1', 0, 50), contraction('q2', 6)];
  M.addBp(s, bp({ pulse: '80', note: '饭后' }));
  M.setGlucose(s, { date: '2026-10-12', slot: 'fasting', value: '5.1' });
  M.addUltrasound(s, { date: '2026-09-25', values: { bpd: '48', efw: '400' }, placenta: '后壁 0 级', note: '' });
  s.prefs.glucoseAfter = 1;
  eq(M.normalize(JSON.parse(JSON.stringify(s))), s);
});

test('normalize：血压、血糖、B 超的清理', () => {
  const base = M.normalize({ profile: { dueDate: DUE } });
  eq([base.prefs, base.bp, base.glucose, base.ultrasounds], [{ glucoseAfter: 2, since: null, lastBackup: null, backupNudged: null, installHintHidden: false, storyCardHidden: null, moodCareHidden: null }, [], [], []]);
  const s = M.normalize({
    profile: { dueDate: DUE },
    prefs: { glucoseAfter: '1' },
    bp: [{ id: 'a', date: '2026-10-12', time: '25:00', sys: 120, dia: 80 }, { id: 'b', date: '2026-10-12', sys: 80, dia: 120 }],
    glucose: [
      { date: '2026-10-12', slot: 'lunch', value: 6.1 },
      { date: '2026-10-12', slot: 'lunch', value: 6.4 },
      { date: '2026-10-12', slot: 'tea', value: 6 },
      { date: '2026-10-12', slot: 'fasting', value: 99 },
    ],
    ultrasounds: [{ id: 'u', date: '2026-09-25', values: { bpd: 48, fl: 'x', hc: 9999 } }, { id: 'v', date: '2026-09-26', values: {} }],
  });
  eq(s.prefs.glucoseAfter, 2, '只认 1 和 2');
  eq(s.bp, [{ id: 'a', date: '2026-10-12', time: '', sys: 120, dia: 80, pulse: null, note: '' }]);
  eq(s.glucose, [{ date: '2026-10-12', slot: 'lunch', value: 6.4 }]);
  eq(s.ultrasounds.map((u) => [u.id, u.values]), [['u', { bpd: 48 }]]);
});

test('normalize：胎动和宫缩记录的清理', () => {
  const base = M.normalize({ profile: { dueDate: DUE } });
  eq([base.kicks, base.contractions], [[], []]);
  const s = M.normalize({
    profile: { dueDate: DUE },
    kicks: [
      { id: 'b', start: at(200), end: at(500), taps: [at(250), at(201), 'x', at(100), at(270)] },
      { id: 'a', start: at(0), end: null, taps: [] },
      { id: 'bad', start: 'yesterday' },
    ],
    contractions: [{ id: 'q', start: at(5), end: at(4) }, { id: 'p', start: at(1), end: at(2) }, { start: at(3) }],
  });
  eq(s.kicks.map((k) => k.id), ['a', 'b'], '按开始时间排');
  eq([s.kicks[1].end, s.kicks[1].taps], [at(260), [at(201), at(250)]], '超过 1 小时的截掉');
  eq(s.contractions, [{ id: 'p', start: at(1), end: at(2) }, { id: 'q', start: at(5), end: null }]);
});

test('normalize：老数据没有用药记录时为空，坏记录清掉', () => {
  eq(M.normalize({ profile: { dueDate: DUE } }).meds, []);
  const s = M.normalize({
    profile: { dueDate: DUE },
    meds: [
      { id: 'a', name: '叶酸', kind: '不认识', start: '2026-02-01', end: '2026-01-01', dose: 3 },
      { id: 'b', name: '没有开始日期' },
      { id: 'a', name: '重复的 id', start: '2026-03-01' },
      { name: '没 id', start: '2026-03-01' },
      null,
    ],
  });
  eq(s.meds, [{ id: 'a', name: '叶酸', kind: 'supplement', dose: '', start: '2026-02-01', end: null, note: '' }]);
});

test('normalize：拒绝没有预产期的数据，清理坏字段', () => {
  eq(M.normalize(null), null);
  eq(M.normalize({ profile: {} }), null);
  eq(M.normalize('oops'), null);
  const s = M.normalize({
    profile: { dueDate: DUE, preWeight: 'abc', nickname: '  一个特别特别特别长的小名字  ' },
    weights: [{ date: '2026-10-12', kg: 56 }, { date: '2026-10-12', kg: 57 }, { date: 'x', kg: 50 }, { date: '2026-10-01', kg: 999 }, null],
    checkups: [
      { id: 'a', title: '有日期', date: '2026-11-01', time: '25:00' },
      { id: 'a', title: '重复的 id', date: '2026-11-02' },
      { id: 'b', title: '既没日期也没孕周' },
      { id: '', title: '没 id', date: '2026-11-01' },
    ],
    notified: { k: '2026-10-12', bad: 1 },
  });
  eq(s.profile, { dueDate: DUE, preWeight: null, height: null, nickname: '一个特别特别特别长的小名' });
  eq([M.normalize({ profile: { dueDate: DUE, height: '1.6' } }).profile.height, M.normalize({ profile: { dueDate: DUE, height: 30 } }).profile.height], [160, null]);
  eq(s.weights, [{ date: '2026-10-12', kg: 57 }]);
  eq(s.checkups.map((c) => [c.id, c.time]), [['a', '']]);
  eq(s.notified, { k: '2026-10-12' });
});

test('normalize：老数据没有 checkups 字段时补上默认日程', () => {
  eq(M.normalize({ profile: { dueDate: DUE } }).checkups.length, C.defaultCheckups().length);
});

test('normalize：老数据没有待产包时补上默认清单，删光了的保持空，坏条目清掉', () => {
  eq(M.normalize({ profile: { dueDate: DUE } }).bag, C.defaultBag());
  eq(M.normalize({ profile: { dueDate: DUE }, bag: [] }).bag, []);
  const s = M.normalize({
    profile: { dueDate: DUE },
    bag: [
      { id: 'x', group: 'mom', name: '  吸奶器  ', done: 'yes' },
      { id: 'x', group: 'mom', name: '重复的 id' },
      { id: 'y', group: '外星', name: '未知分类', note: 7, done: true, custom: true },
      { id: 'z', group: 'baby', name: '   ' },
      { name: '没 id' },
      null,
    ],
  });
  eq(s.bag, [
    { id: 'x', group: 'mom', name: '吸奶器', note: '', done: false, custom: false },
    { id: 'y', group: 'misc', name: '未知分类', note: '', done: true, custom: true },
  ]);
});

test('内置的产检、待产包：说明文字按编号从内容里拿，只存编号的读得出；产检的标题、检查项目、准备事项改过的照用', () => {
  const s = M.createState({ dueDate: DUE });
  const before = JSON.stringify(s);
  const slim = M.slim(s);
  eq(JSON.stringify(s), before, '不改原来的');
  eq(slim.checkups.find((c) => c.id === 'nt'), { id: 'nt', date: null, time: '', done: false }, '内置的产检只留编号、日期、做没做');
  eq(slim.bag.find((b) => b.id === 'diapers'), { id: 'diapers', done: false }, '内置的待产包只留编号、勾没勾');
  eq(M.normalize(JSON.parse(JSON.stringify(slim))), s, '只存编号的读回来和带说明文字的一样');

  const ogtt = s.checkups.find((c) => c.id === 'ogtt');
  M.updateCheckup(s, 'ogtt', { title: ogtt.title, date: '2026-10-13', time: '', items: ogtt.items.slice(), prep: ogtt.prep });
  eq(M.slim(s).checkups.find((c) => c.id === 'ogtt'), { id: 'ogtt', date: '2026-10-13', time: '', done: false }, '打开产检、只改了日期就保存：别的不算改过');
  M.updateCheckup(s, 'nt', { title: 'NT 和早唐', date: '2026-07-20', time: '08:30', items: ['NT 超声'], prep: '' });
  eq(M.slim(s).checkups.find((c) => c.id === 'nt'), { id: 'nt', date: '2026-07-20', time: '08:30', done: false, title: 'NT 和早唐', items: ['NT 超声'], prep: '' },
    '改过的标题、检查项目，清空的准备事项都存着');
  eq(M.normalize(JSON.parse(JSON.stringify(M.slim(s)))), s, '改过的读回来不变');

  const old = JSON.parse(JSON.stringify(s));
  Object.assign(old.checkups.find((c) => c.id === 'w28'), { tip: '以前存的说明', start: 1, end: 2, target: 1 });
  Object.assign(old.bag.find((b) => b.id === 'diapers'), { group: 'docs', name: '以前存的名字', note: '以前的备注' });
  const back = M.normalize(old);
  eq(back.checkups.find((c) => c.id === 'w28'), s.checkups.find((c) => c.id === 'w28'), '小贴士、孕周窗口以内容为准');
  eq(back.bag.find((b) => b.id === 'diapers'), s.bag.find((b) => b.id === 'diapers'), '待产包的分类、名字、备注以内容为准');

  const mine = M.addCheckup(s, { title: '牙科检查', date: '2026-11-01', items: [] });
  const item = M.addBagItem(s, 'baby', '安抚奶嘴');
  eq([M.slim(s).checkups.find((c) => c.id === mine.id), M.slim(s).bag.find((b) => b.id === item.id)], [mine, item], '自己加的照原样存');

  const retired = M.normalize({
    profile: { dueDate: DUE },
    checkups: [{ id: 'retired', title: '以前的内置', target: 100 }, { id: 'retired-slim', date: '2026-11-01' }],
    bag: [{ id: 'old-item', group: 'mom', name: '以前的物品' }, { id: 'old-slim', done: true }],
  });
  eq([retired.checkups.map((c) => c.id), retired.bag.map((b) => b.id)], [['retired'], ['old-item']], '内容里没有的编号：带文字的照用，只有编号的读不出来就不要');
});

// 备份是 zip：里面的文字自己换成字节（单元测试跑在 JavaScriptCore 里，没有 TextEncoder）
const { fflate } = globalThis;
const u8 = (text) => Uint8Array.from(unescape(encodeURIComponent(text)), (c) => c.charCodeAt(0));
const zipOf = (files) => fflate.zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [n, u8(t)])));
const backupError = (bytes) => {
  try {
    globalThis.Baby.sync.readBackup(bytes);
  } catch (e) {
    return zh(e.message);
  }
  return '';
};

test('备份：打成 zip，里面是 main.json、每个月的 records 和 device.json；导入后一样，emoji 也不坏', () => {
  const Sy = globalThis.Baby.sync;
  const s = M.createState({ dueDate: DUE, preWeight: 52 });
  M.upsertWeight(s, '2026-10-12', 56.2);
  M.upsertWeight(s, '2026-09-30', 55.8);
  globalThis.Baby.journal.add(s, { mood: 'happy', text: '今天很好😀👶🏻', date: '2026-10-11' }, '2026-10-12', Date.UTC(2026, 9, 11, 4));
  s.prefs.lastBackup = '2026-10-01';
  s.prefs.installHintHidden = true;
  s.notified.x = '2026-10-10';
  s.edits['weight:2026-10-12'] = Date.now();
  s.removed['weight:2026-10-01'] = { on: D.today(), at: Date.now(), sig: '0a1b2c3d' };
  const saved = M.normalize(JSON.parse(JSON.stringify(s)));
  const zip = Sy.packBackup(saved, new Date('2026-10-12T10:00:00Z'));
  eq([zip[0], zip[1]], [0x50, 0x4b], '是 zip');
  const inside = fflate.unzipSync(zip);
  eq(Object.keys(inside).sort(), ['device.json', 'main.json', 'records-2026-09.json', 'records-2026-10.json'], '不带改过的时间、删过的标记');
  const back = Sy.readBackup(zip);
  eq(back, { ...saved, edits: {}, removed: {} }, '导入后一样，改过的时间、删过的标记从空的开始');
  eq([back.journal[0].text, back.prefs.installHintHidden, back.notified.x], ['今天很好😀👶🏻', true, '2026-10-10'], 'emoji 没坏，这台设备自己的设置也带着');
});

test('备份：只认新的 zip；旧的 .json、坏文件、以后的版本给出中文提示；多套一层文件夹、macOS 的 __MACOSX 不碍事', () => {
  const Sy = globalThis.Baby.sync;
  const s = M.createState({ dueDate: DUE });
  M.upsertWeight(s, '2026-10-12', 56.2);
  const files = Sy.backupFiles(s, new Date('2026-10-12T10:00:00Z'));
  eq(backupError(u8(JSON.stringify({ app: 'honey-pot', ...s }, null, 2))), '这是旧版蜜罐导出的备份（.json），新版只能导入 .zip 的备份');
  eq(backupError(u8(' \n{"profile":{}}')), backupError(u8('{}')), '前面有空行的旧备份也认得出');
  eq(backupError(u8('不是备份')), '这个文件打不开，不是有效的备份');
  eq(backupError(zipOf({ 'records-2026-10.json': files['records-2026-10.json'] })), '这个文件打不开，不是有效的备份', '没有 main.json');
  eq(backupError(zipOf({ 'main.json': JSON.stringify({ app: 'honey-pot', ...s }) })), '这个文件打不开，不是有效的备份', 'main.json 是旧格式');
  eq(backupError(zipOf({ 'main.json': files['main.json'].replace('"format":2', '"format":3') })), '这个备份是更新版本的蜜罐导出的，先把这台的蜜罐更新到最新再导入');
  eq(backupError(zipOf({ 'main.json': '{"app":"honey-pot","format":2,"profile":{}}' })), '备份里没找到预产期，可能不是蜜罐导出的');
  const changes = JSON.stringify({ mummy: { edits: { 'weight:2026-10-12': Date.now() }, removed: {} } });
  const nested = zipOf({
    '蜜罐备份/main.json': files['main.json'],
    '蜜罐备份/records-2026-10.json': files['records-2026-10.json'],
    '蜜罐备份/changes-2026-10.json': changes,
    '__MACOSX/蜜罐备份/main.json': 'junk',
    '__MACOSX/蜜罐备份/._records-2026-10.json': 'junk',
  });
  const back = Sy.readBackup(nested);
  eq([back.weights, back.edits], [s.weights, {}], '读的是文件夹里的，changes 不理');
});

// ---------- calendar ----------

test('日历时长格式', () => {
  eq([750, -240, 480, 60, 0, -750].map(Cal.duration), ['PT12H30M', '-PT4H', 'PT8H', 'PT1H', 'PT0M', '-PT12H30M']);
});

test('日历文本转义', () => {
  eq(Cal.escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
});

test('日历长行按字节折行，不拆汉字', () => {
  const line = `DESCRIPTION:${'孕期产检提醒🍯'.repeat(12)}`;
  const folded = Cal.fold(line);
  for (const part of folded.split('\r\n')) ok(utf8Bytes(part) <= 75, `超长：${utf8Bytes(part)} 字节`);
  eq(folded.split('\r\n').map((p, i) => (i ? p.slice(1) : p)).join(''), line);
  eq(Cal.fold('SHORT'), 'SHORT');
});

test('日历：全天产检带前一晚 8 点和当天 8 点提醒', () => {
  const ck = nt();
  const ics = Cal.build([Cal.checkupEvent(ck, M.checkupStatus(ck, DUE, '2026-07-01'))], new Date('2026-07-01T02:03:04.567Z'));
  ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  ok(!/[^\r]\n/.test(ics), '必须用 CRLF 换行');
  const unfolded = ics.replace(/\r\n /g, '');
  for (const s of ['UID:nt@honey-pot', 'DTSTAMP:20260701T020304Z', 'DTSTART;VALUE=DATE:20260717', 'DTEND;VALUE=DATE:20260718', 'SUMMARY:产检 · NT 检查', 'TRIGGER:-PT4H', 'TRIGGER:PT8H', '建议日期']) {
    ok(unfolded.includes(s), `缺少 ${s}`);
  }
});

test('日历：有时间的产检，前一晚 8 点和提前 1 小时提醒，跨午夜正确', () => {
  const ck = { ...nt(), date: '2026-07-17', time: '08:30' };
  const ics = Cal.build([Cal.checkupEvent(ck, M.checkupStatus(ck, DUE, '2026-07-01'))], new Date()).replace(/\r\n /g, '');
  for (const s of ['DTSTART:20260717T083000', 'DTEND:20260717T093000', 'TRIGGER:-PT12H30M', 'TRIGGER:-PT1H']) ok(ics.includes(s), `缺少 ${s}`);
  ok(!ics.includes('建议日期'), '约好的日期不该写建议日期');
  const late = Cal.build([{ uid: 'x', title: 't', date: '2026-12-31', time: '23:30', alarms: [] }], new Date());
  ok(late.includes('DTEND:20270101T003000'), late);
});

// ---------- 备份提醒 ----------

test('备份提醒：没记录不提醒，开始用一周后还没备份就提醒', () => {
  const s = M.createState({ dueDate: DUE }, '2026-10-01');
  eq(M.backupReminder(s, '2026-10-20'), null, '没有记录');
  M.upsertWeight(s, '2026-10-02', 55);
  eq(M.backupReminder(s, '2026-10-07'), null, '才用了 6 天');
  eq(M.backupReminder(s, '2026-10-08'), { last: null, days: null });
  const old = M.normalize({ profile: { dueDate: DUE }, weights: [{ date: '2026-10-02', kg: 55 }] });
  eq(M.backupReminder(old, '2026-10-02'), { last: null, days: null }, '不知道哪天开始用的老数据直接提醒');
});

test('备份提醒：备份后 30 天再提醒，「过几天再说」隔一周', () => {
  const s = M.createState({ dueDate: DUE }, '2026-09-01');
  M.updateCheckup(s, 'nt', { done: true });
  M.markBackedUp(s, '2026-09-10');
  eq(M.backupReminder(s, '2026-10-09'), null, '29 天');
  eq(M.backupReminder(s, '2026-10-10'), { last: '2026-09-10', days: 30 });
  M.snoozeBackup(s, '2026-10-10');
  eq(M.backupReminder(s, '2026-10-16'), null, '刚点过「过几天再说」');
  eq(M.backupReminder(s, '2026-10-17'), { last: '2026-09-10', days: 37 });
  M.markBackedUp(s, '2026-10-17');
  eq([s.prefs.backupNudged, M.backupReminder(s, '2026-10-18')], [null, null], '备份后清掉「过几天再说」');
  const back = M.normalize(JSON.parse(JSON.stringify(s)));
  eq(back.prefs, s.prefs, '存取后不变');
});

// ---------- B 超单文字识别 ----------

test('B 超识别：叙述式报告，厘米换成毫米，胎盘和胎位也认出来', () => {
  const text = `超声所见：宫内可见一胎儿，胎心搏动可见，胎心率约142次/分。
双顶径约6.2cm，头围约22.6cm，腹围约20.3cm，股骨长约4.5cm。
胎盘位于子宫后壁，成熟度0级。羊水最大深度约5.1cm，羊水指数12.3cm。
估测胎儿体重约640g±94g。胎儿头位，脐带绕颈一周。
检查日期：2026-10-09`;
  const r = M.parseUltrasoundText(text, '2026-10-12');
  eq(r.values, { bpd: 62, hc: 226, ac: 203, fl: 45, fhr: 142, afi: 12.3, dvp: 5.1, efw: 640 });
  eq(r.date, '2026-10-09');
  eq([r.placenta, r.placentaMm, r.placentaGrade], ['后壁', null, '0']);
  eq(r.note, '头位，脐带绕颈一周');
});

test('B 超识别：医院常见格式，不把肱骨长、胎盘厚度当成测量值，不认 S/D、打印时间', () => {
  const text = `检查部位：产科（中晚孕） 检查日期：2026-10-09
打印时间：2026-10-10 08:12
胎心搏动可见，胎心率：148次/分，心律齐。
双顶径：62mm，头围：226mm，腹围：203mm，股骨长：45mm，肱骨长：40mm。
胎盘：位于子宫前壁，厚约25mm，成熟度Ⅰ级，下缘距宫颈内口>70mm。
羊水：最大深度约52mm，羊水指数约125mm。
脐动脉S/D：2.8 PI 1.0 RI 0.6`;
  const r = M.parseUltrasoundText(text, '2026-10-12');
  eq(r.values, { bpd: 62, hc: 226, ac: 203, fl: 45, fhr: 148, afi: 12.5, dvp: 5.2 });
  eq([r.date, r.placenta, r.placentaMm, r.placentaGrade], ['2026-10-09', '前壁', 25, 'I']);
  eq(M.parseUltrasoundText('卵黄囊直径约4mm，胎芽长约12mm，心率约160次/分', '2026-10-12').values, { crl: 12, fhr: 160 }, '孕早期');
  eq(M.parseUltrasoundText('ＢＰＤ：６２．４ｍｍ', '2026-10-12').values, { bpd: 62.4 }, '全角');
});

test('B 超识别：iPhone 拷贝出来的表格（一行几项、英文缩写）', () => {
  const text = `姓名 张三 年龄 29岁
出生日期 1997-03-02
检查时间 2026/10/09 10:21
BPD 62.4mm HC 226mm AC 203mm FL 45.0mm
FHR 142bpm AFI 4.6cm EFW 640g
胎盘：前壁 Ⅰ级
末次月经 2026-04-24`;
  const r = M.parseUltrasoundText(text, '2026-10-12');
  eq(r.values, { bpd: 62.4, hc: 226, ac: 203, fl: 45, fhr: 142, afi: 4.6, efw: 640 });
  eq(r.date, '2026-10-09', '优先用写着「检查时间」的日期');
  eq([r.placenta, r.placentaGrade], ['前壁', 'I']);
});

test('B 超识别：胎盘方位、厚度、成熟度', () => {
  const p = (text) => {
    const r = M.parseUltrasoundText(text, '2026-10-12');
    return [r.placenta, r.placentaMm, r.placentaGrade];
  };
  eq(p('胎盘方位：前壁，胎盘厚度：15mm，胎盘成熟度：0；'), ['前壁', 15, '0'], '一行写完，成熟度后面没写「级」');
  eq(p('胎盘方位：后壁\n胎盘厚度：2.8cm\n胎盘成熟度：Ⅱ级'), ['后壁', 28, 'II'], '一项一行，厘米换成毫米');
  eq(p('胎盘：位于后壁\n厚度：31mm\n成熟度：I级'), ['后壁', 31, 'I'], '下面几行没写「胎盘」');
  eq(p('颈项透明层厚度1.4mm\n胎盘位于前壁。NT 1.4mm'), ['前壁', null, ''], 'NT 的厚度不是胎盘的');
  eq(p('胎盘位于前壁，颈项透明层厚度6mm'), ['前壁', null, ''], '同一行也不算');
  eq(p('胎盘位于前壁。子宫壁厚约8mm'), ['前壁', null, ''], '句号后面的不算');
  eq(p('胎盘厚度：120mm'), ['', null, ''], '超出范围的不要');
  eq(M.splitPlacenta({ placenta: '后壁 I 级' }), { placenta: '后壁', placentaGrade: 'I' }, '以前写在一格里的拆开');
  eq(M.splitPlacenta({ placenta: '前壁，成熟度Ⅱ级' }), { placenta: '前壁', placentaGrade: 'II' });
  eq(M.splitPlacenta({ placenta: '前壁下缘' }), { placenta: '前壁下缘', placentaGrade: '' });
  eq(M.splitPlacenta({ placenta: '后壁 I 级', placentaGrade: 'II' }), { placenta: '后壁 I 级', placentaGrade: 'II' }, '分开记过的不再拆');
});

test('B 超识别：括号缩写、换行、四象限羊水、毫米写的羊水', () => {
  let r = M.parseUltrasoundText('双顶径(BPD)：58.2mm\n股骨长\n41.3 mm\n羊水指数：3.2+4.1+2.8+2.5=12.6cm', '2026-10-12');
  eq(r.values, { bpd: 58.2, fl: 41.3, afi: 12.6 });
  eq(M.parseUltrasoundText('AFI 3.0+4.0+2.0+3.0cm', '2026-10-12').values, { afi: 12 }, '没写总和时自己加');
  eq(M.parseUltrasoundText('AFI 126mm', '2026-10-12').values, { afi: 12.6 });
  eq(M.parseUltrasoundText('头臀长 CRL 12mm，NT 1.4mm', '2026-10-12').values, { crl: 12 });
  eq(M.parseUltrasoundText('头臀长 CRL 12mm，NT 1.4mm', '2026-10-12').note, 'NT 1.4 mm');
  eq(M.parseUltrasoundText('头臀长度: 45mm\n股骨长度: 9mm', '2026-10-12').values, { crl: 45, fl: 9 }, '写成「长度」');
  eq(M.parseUltrasoundText('股骨长度\n头臀长度\n9mm\n45mm', '2026-10-12').values, { crl: 45, fl: 9 }, '一列一列拷出来的「长度」');
});

test('B 超识别：表格被一列一列拷出来时，名字和数按顺序配对', () => {
  eq(M.parseUltrasoundText('双顶径\n头围\n腹围\n股骨长\n6.2cm\n22.6cm\n20.3cm\n4.5cm', '2026-10-12').values, { bpd: 62, hc: 226, ac: 203, fl: 45 });
  eq(M.parseUltrasoundText('BPD\nHC\nAC\nFL\n62mm\n226mm\n203mm\n45mm', '2026-10-12').values, { bpd: 62, hc: 226, ac: 203, fl: 45 }, '只有缩写');
  eq(M.parseUltrasoundText('测量项目\n双顶径\n股骨长\nBPD\nFL\n结果\n62 mm\n45 mm', '2026-10-12').values, { bpd: 62, fl: 45 }, '中文名一列、缩写一列');
  eq(M.parseUltrasoundText('双顶径\n头围\n腹围\n62mm\n226mm', '2026-10-12').values, { ac: 62 }, '个数对不上时不配对，只剩紧挨着的那一对');
});

test('B 超识别：比值、超出范围、单词里的缩写都不会被误认', () => {
  const r = M.parseUltrasoundText('HC/AC 1.11 FL/BPD 0.72 头围/腹围比值 0.98 FLOW 12 BPD 620mm 头围 HC 2.1cm', '2026-10-12');
  eq(r.values, { hc: 21 }, '比值和 620mm 都要跳过');
  eq(M.parseUltrasoundText('胎心率142次/分', '2026-10-12').values, { fhr: 142 }, '次/分 不能当成比值去掉');
  eq(M.parseUltrasoundText('随便一段文字，没有数值', '2026-10-12'), { values: {}, date: null, placenta: '', placentaMm: null, placentaGrade: '', note: '' });
});

test('B 超识别：日期不晚于今天，没有关键词时取最近的一个', () => {
  eq(M.parseUltrasoundText('2026年9月25日 复查 2026.10.20', '2026-10-12').date, '2026-09-25', '以后的日期不要');
  eq(M.parseUltrasoundText('末次月经 2026-04-24  2026-10-09', '2026-10-12').date, '2026-10-09');
  eq(M.parseUltrasoundText('2026-02-30', '2026-10-12').date, null, '不存在的日期不要');
});

// ---------- 睡前故事 ----------

// 小目录：中文连载 zs、中文散篇 zp、英文连载 es 和它的续集 es2、英文散篇 ep
const story = (c, n, extra = {}) => ({ id: `${c}-0${n}`, c, n, title: `${c}${n}`, min: 5, ...extra });
const IDX = {
  collections: [
    { id: 'zs', title: '中文连载', author: '甲', lang: 'zh', kind: 'serial', url: 'https://z/s' },
    { id: 'zp', title: '中文散篇', author: '', lang: 'zh', kind: 'set', url: 'https://z/p' },
    { id: 'es', title: 'Serial', author: 'A', lang: 'en', kind: 'serial', url: 'https://e/s' },
    { id: 'es2', title: 'Sequel', author: 'A', lang: 'en', kind: 'serial', url: 'https://e/s2', after: 'es' },
    { id: 'ep', title: 'Tales', author: 'B', lang: 'en', kind: 'set', url: 'https://e/p' },
  ],
  stories: [
    story('zs', 1), story('zs', 2), story('zs', 3),
    story('zp', 1), story('zp', 2, { author: '乙', url: 'https://z/p2' }), story('zp', 3), story('zp', 4),
    story('es', 1), story('es', 2), story('es2', 1), story('es2', 2),
    story('ep', 1), story('ep', 2), story('ep', 3),
  ],
  birds: ['一', '二', '三'],
};
const NIGHT = '2026-10-16';
const nights = (n, from = NIGHT) => Array.from({ length: n }, (_, i) => D.addDays(from, i));

test('故事记录：新建时是空的，老数据和乱数据都能整理好', () => {
  eq(M.createState({ dueDate: DUE }).stories, St.empty());
  const old = M.createState({ dueDate: DUE });
  delete old.stories;
  eq(M.normalize(old).stories, St.empty(), '没有这一项的老数据');
  const st = St.normalize({
    tonight: { date: NIGHT, id: 'zs-01', passed: ['zp-01', 'zp-01', '<x>', 3] },
    done: { 'zs-01': NIGHT, 'zs-02': '昨天', 'Bad Id': NIGHT },
    favorites: ['ep-01', 'ep-01', null],
    blocked: 'zs',
    lang: 'fr',
    rate: 3,
    voices: { zh: 'Tingting', en: 42 },
    big: 'yes',
  });
  eq(st.tonight, { date: NIGHT, id: 'zs-01', passed: ['zp-01'] });
  eq(st.done, { 'zs-01': NIGHT });
  eq(st.favorites, ['ep-01']);
  eq([st.blocked, st.lang, st.rate, st.voices, st.big], [[], 'all', 0.9, { zh: 'Tingting', en: '' }, false]);
  eq(St.normalize({ tonight: { date: '2026-02-30', id: 'zs-01' } }).tonight, null, '日期不对');
});

test('故事：19 点起算晚上，凌晨 4 点前还算前一晚', () => {
  eq([18, 19, 23, 0, 3, 4].map(St.isEvening), [false, true, true, true, true, false]);
  eq(St.nightOf(NIGHT, 21), NIGHT);
  eq(St.nightOf(NIGHT, 2), '2026-10-15');
  eq(St.nightOf('2026-11-01', 1), '2026-10-31');
});

test('今晚的故事：同一天总是同一篇，不同的晚上中英文都会轮到，续集不会先出', () => {
  const st = St.empty();
  eq(St.tonight(IDX, st, NIGHT).id, St.tonight(IDX, St.empty(), NIGHT).id, '同一天');
  const picked = nights(40).map((d) => St.tonight(IDX, st, d));
  const langs = new Set(picked.map((s) => IDX.collections.find((c) => c.id === s.c).lang));
  eq([...langs].sort(), ['en', 'zh']);
  ok(new Set(picked.map((s) => s.c)).size >= 3, '各部都会轮到');
  ok(picked.every((s) => s.c !== 'es2'), '续集要等前一部读完');
  ok(picked.every((s) => s.c !== 'zs' && s.c !== 'es' ? true : s.n === 1), '连载从第一章开始');
});

test('今晚的故事：读到一半的连载第二天接着下一章，读完当晚还停在这篇', () => {
  const st = St.empty();
  St.select(IDX, st, NIGHT, 'zs-01');
  eq(St.markRead(st, NIGHT, 'zs-01'), null, '之前没读过');
  eq(St.tonight(IDX, st, NIGHT).id, 'zs-01', '读完当晚不跳走');
  eq(St.tonight(IDX, st, '2026-10-17').id, 'zs-02', '第二天接着读');
  St.markRead(st, '2026-10-17', 'zs-02');
  St.select(IDX, st, '2026-10-18', 'es-01');
  St.markRead(st, '2026-10-18', 'es-01');
  eq(St.tonight(IDX, st, '2026-10-19').id, 'es-02', '两部都在读时，接着最近读的那部');
  St.markRead(st, '2026-10-19', 'es-02');
  eq(St.tonight(IDX, st, '2026-10-20').id, 'zs-03');
  st.lang = 'en';
  ok(St.tonight(IDX, st, '2026-10-20').c !== 'zs', '只听英文时不推中文连载');
  st.blocked = ['ep'];
  eq(St.tonight(IDX, st, '2026-10-20').id, 'es2-01', '前一部读完，续集出来了');
});

test('今晚的故事：散篇先挑没读过的，全读过也还有得挑', () => {
  const st = St.empty();
  st.lang = 'zh';
  St.block(st, 'zs');
  ['zp-01', 'zp-02', 'zp-04'].forEach((id) => St.markRead(st, '2026-10-01', id));
  st.tonight = null;
  ok(nights(10).every((d) => St.tonight(IDX, st, d).id === 'zp-03'), '只剩一篇没读');
  St.markRead(st, '2026-10-02', 'zp-03');
  st.tonight = null;
  ok(nights(10).every((d) => St.tonight(IDX, st, d).c === 'zp'), '都读过了照样有');
});

test('换一个：今晚换掉的不再出现，全换过一轮再从头来', () => {
  const st = St.empty();
  const seen = [St.tonight(IDX, st, NIGHT).id];
  for (let i = 0; i < 8; i += 1) seen.push(St.swap(IDX, st, NIGHT).id);
  // 能出的一共 9 篇：两部连载的第一章 + 散篇 4 + 3
  eq(new Set(seen).size, 9, seen.join());
  ok(!seen.includes('es2-01'), '续集不出');
  const last = seen[seen.length - 1];
  const again = St.swap(IDX, st, NIGHT);
  ok(again && again.id !== last, '一轮之后接着换');
  eq(St.tonight(IDX, st, NIGHT).id, again.id, '换完就固定下来');
  ok(St.tonight(IDX, st, '2026-10-17').id, '第二天重新挑');
  eq(st.tonight.date, NIGHT);
});

test('换一个：只剩一篇时原样返回，全挡掉时没有故事', () => {
  const st = St.empty();
  ['zs', 'zp', 'es', 'es2'].forEach((c) => St.block(st, c));
  ['ep-01', 'ep-02'].forEach((id) => St.block(st, id));
  eq(St.tonight(IDX, st, NIGHT).id, 'ep-03');
  eq(St.swap(IDX, st, NIGHT).id, 'ep-03');
  St.block(st, 'ep-03');
  eq(St.tonight(IDX, st, NIGHT), null);
  eq(St.swap(IDX, st, NIGHT), null);
  St.unblock(st, 'ep');
  eq(St.tonight(IDX, st, NIGHT), null, '挡掉的单篇还挡着');
  St.unblock(st, 'ep-02');
  eq(St.tonight(IDX, st, NIGHT).id, 'ep-02');
});

test('不想再看到：挡掉今晚这篇就换一篇，挡掉整部就整部不出', () => {
  const st = St.empty();
  const first = St.tonight(IDX, st, NIGHT);
  St.select(IDX, st, NIGHT, first.id);
  St.block(st, first.id);
  const next = St.tonight(IDX, st, NIGHT);
  ok(next && next.id !== first.id, '换了一篇');
  St.block(st, 'zp');
  ok(nights(30).every((d) => St.tonight(IDX, st, d).c !== 'zp'), '整部不出');
  St.select(IDX, st, NIGHT, 'zs-02');
  St.block(st, 'zs-02');
  St.markRead(st, NIGHT, 'zs-01');
  st.tonight = null;
  st.lang = 'zh';
  eq(St.tonight(IDX, st, '2026-10-17').id, 'zs-03', '连载里挡掉的一章跳过');
});

test('换语言：今晚这篇对不上就重挑；自己从目录选的在同语言下不变', () => {
  const st = St.empty();
  St.select(IDX, st, NIGHT, 'zp-02');
  St.setLang(IDX, st, NIGHT, 'zh');
  eq(St.tonight(IDX, st, NIGHT).id, 'zp-02');
  St.setLang(IDX, st, NIGHT, 'en');
  eq(IDX.collections.find((c) => c.id === St.tonight(IDX, st, NIGHT).c).lang, 'en');
  St.setLang(IDX, st, NIGHT, 'jp');
  eq(st.lang, 'en', '不认识的语言不改');
});

test('收藏、取消读完、每晚一句、作者和章节', () => {
  const st = St.empty();
  eq([St.toggleFavorite(st, 'ep-01'), St.toggleFavorite(st, 'zp-01'), St.toggleFavorite(st, 'ep-01')], [true, true, false]);
  eq(st.favorites, ['zp-01']);
  St.markRead(st, '2026-10-01', 'zp-01');
  const before = St.markRead(st, NIGHT, 'zp-01');
  eq(before, '2026-10-01');
  St.unmarkRead(st, 'zp-01', before);
  eq(st.done['zp-01'], '2026-10-01', '撤销时恢复成上次读的日期');
  St.unmarkRead(st, 'zp-01', null);
  ok(!('zp-01' in st.done));
  eq(['2026-01-01', '2026-01-02', '2026-01-04', '2025-12-31'].map((d) => St.birdOf(IDX, d)), ['一', '二', '一', '三']);
  const a = St.info(IDX, St.find(IDX, 'zs-02'));
  eq([a.author, a.url, a.position], ['甲', 'https://z/s', '第 2/3 章']);
  const b = St.info(IDX, St.find(IDX, 'zp-02'));
  eq([b.author, b.url, b.position], ['乙', 'https://z/p2', '']);
  St.markRead(st, NIGHT, 'zs-01');
  St.block(st, 'ep');
  const cat = St.catalog(IDX, st);
  eq(cat.map((x) => x.collection.id), ['zs', 'zp', 'es', 'es2', 'ep']);
  eq([cat[0].next.id, cat[0].stories[0].read, cat[1].stories[0].favorite, cat[4].blocked], ['zs-02', true, true, true]);
});

test('故事库：编号唯一、都能存下，每部都有内容', () => {
  const idx = globalThis.Baby.storyIndex;
  const ids = idx.stories.map((s) => s.id);
  eq(new Set(ids).size, ids.length, '编号重复');
  eq(St.normalize({ favorites: ids }).favorites.length, ids.length, '有编号存不下');
  for (const c of idx.collections) {
    const list = idx.stories.filter((s) => s.c === c.id);
    ok(list.length && list.length === c.count, `${c.id} 篇数不对`);
    ok(['zh', 'en'].includes(c.lang) && ['serial', 'set'].includes(c.kind), `${c.id} 语言或类型不对`);
    ok(!c.after || idx.collections.some((x) => x.id === c.after), `${c.id} 的前一部不存在`);
    eq(list.map((s) => s.n), list.map((_, i) => i + 1), `${c.id} 序号不连续`);
  }
  ok(idx.stories.every((s) => s.title && s.min >= 1), '有篇没标题或时长');
  ok(idx.birds.length >= 30 && idx.birds.every((b) => typeof b === 'string' && b.length > 4), '飞鸟集');
  const st = St.empty();
  ok(nights(60).every((d) => St.tonight(idx, st, d)), '每晚都有');
});

// ---------- journal ----------

const J = globalThis.Baby.journal;
const mood = (over = {}) => ({ date: '2026-10-12', mood: 'happy', text: '今天天气很好', ...over });
const NOON = new Date(2026, 9, 12, 12, 5).getTime();

test('心情：表单校验', () => {
  eq(J.entryError(mood(), '2026-10-12'), null);
  eq(J.entryError(mood({ text: '' }), '2026-10-12'), null, '只选心情不写字也行');
  eq(zh(J.entryError(mood({ mood: '' }), '2026-10-12')), '先选一个心情吧');
  eq(zh(J.entryError(mood({ mood: 'angry' }), '2026-10-12')), '先选一个心情吧');
  eq(zh(J.entryError(mood({ date: '' }), '2026-10-12')), '选一下日期');
  eq(zh(J.entryError(mood({ date: '2026-10-13' }), '2026-10-12')), '日期不能晚于今天');
  eq(zh(J.entryError(mood({ text: '好'.repeat(J.TEXT_MAX + 1) }), '2026-10-12')), `写得太长啦，最多 ${J.TEXT_MAX} 字`);
  eq(J.entryError(mood({ text: `${'好'.repeat(J.TEXT_MAX - 2)}\n\n\n\n\n` }), '2026-10-12'), null, '多余的空行不算字数');
});

test('心情：新增带上几点，补记的不带；新的排前面，修改后重新排，删除能放回去', () => {
  const s = M.createState({ dueDate: DUE });
  eq(s.journal, []);
  const a = J.add(s, mood({ text: '  第一行\r\n\r\n\r\n\r\n第二行  ' }), '2026-10-12', NOON);
  eq([a.time, a.text], ['12:05', '第一行\n\n第二行']);
  ok(/^j-/.test(a.id));
  const b = J.add(s, mood({ date: '2026-10-10', mood: 'tired' }), '2026-10-12', NOON);
  eq(b.time, '', '补记的不知道几点');
  const c = J.add(s, mood({ mood: 'calm' }), '2026-10-12', NOON + 3600e3);
  eq(s.journal.map((e) => e.id), [c.id, a.id, b.id]);
  J.update(s, b.id, mood({ date: '2026-10-12', mood: 'low', text: '改过' }));
  eq(s.journal.map((e) => e.id), [c.id, a.id, b.id], '没有时间的排在同一天最后');
  J.update(s, c.id, mood({ date: '2026-10-01', mood: 'calm' }));
  eq(s.journal.map((e) => e.id), [a.id, b.id, c.id]);
  eq(J.update(s, 'nope', mood()), null);
  const removed = J.remove(s, b.id);
  eq([removed.entry.text, removed.index, s.journal.length], ['改过', 1, 2]);
  s.journal.splice(removed.index, 0, removed.entry);
  eq(s.journal.map((e) => e.id), [a.id, b.id, c.id]);
  eq(J.remove(s, 'nope'), null);
  eq(J.onDay(s.journal, '2026-10-12').length, 2);
  eq(J.moodOf('tired').name, '累累');
});

test('心情：同一分钟内按创建先后排，旧备份也能读出最新一条', () => {
  const entry = { date: '2026-10-12', time: '20:28', text: '' };
  const id = (ms) => `j-${ms.toString(36)}abcd`;
  const list = J.normalize([
    { ...entry, id: id(NOON), mood: 'excited' },
    { ...entry, id: id(NOON + 5000), mood: 'calm' },
  ]);
  eq(list.map((e) => e.mood), ['calm', 'excited']);
});

test('心情时间线：按天分组带孕龄，每月条数算全部，只显示前几条', () => {
  const s = M.createState({ dueDate: DUE });
  [['2026-09-28', 'calm'], ['2026-10-01', 'happy'], ['2026-10-12', 'tired'], ['2026-10-12', 'excited']].forEach(([date, m], i) =>
    J.add(s, mood({ date, mood: m }), '2026-10-12', NOON + i * 60e3));
  const all = J.timeline(s.journal, DUE);
  eq(all.days.map((d) => [d.date, d.entries.length]), [['2026-10-12', 2], ['2026-10-01', 1], ['2026-09-28', 1]]);
  eq(all.days[0].entries.map((e) => e.mood), ['excited', 'tired']);
  eq(all.days[0].ga, D.gestation(DUE, '2026-10-12').days);
  eq([all.days[2].month, all.months, all.more], ['2026-09', { '2026-10': 3, '2026-09': 1 }, 0]);
  const some = J.timeline(s.journal, DUE, 3);
  eq([some.days.length, some.more, some.months['2026-09']], [2, 1, 1]);
  eq(J.timeline([], DUE), { days: [], months: {}, more: 0 });
});

test('心情月历：阶段、翻月、一个月的格子、连着记了几天', () => {
  // 预产期 2027-01-29：末次月经 2026-04-24，14 周是 07-31，28 周是 11-06
  eq(['2026-04-23', '2026-04-24', '2026-07-30', '2026-07-31', '2026-11-05', '2026-11-06'].map((d) => J.stageOn(d, DUE, null)),
    ['pre', 'early', 'early', 'mid', 'mid', 'late']);
  eq([J.stageOn('2027-01-19', DUE, '2027-01-20'), J.stageOn('2027-01-20', DUE, '2027-01-20'), J.stageOn('2027-03-01', DUE, null)], ['late', 'post', 'late'], '出生那天起算产后');
  eq([J.shiftMonth('2026-10', -1), J.shiftMonth('2026-01', -1), J.shiftMonth('2026-12', 1), J.shiftMonth('2026-10', -22)], ['2026-09', '2025-12', '2027-01', '2024-12']);

  const s = M.createState({ dueDate: DUE });
  [['2026-10-12', 'tired'], ['2026-10-12', 'excited'], ['2026-10-11', 'calm'], ['2026-10-01', 'happy'], ['2026-09-30', 'low']].forEach(([date, m], i) =>
    J.add(s, mood({ date, mood: m }), '2026-10-12', NOON + i * 60e3));
  const cal = J.calendar(s.journal, '2026-10', { dueDate: DUE, birthDate: null, today: '2026-10-12' });
  eq([cal.cells.length, cal.cells.slice(0, 3), cal.days], [34, [null, null, null], 3], '10 月 1 日是周四，前面空 3 格；记了 3 天');
  const c = (date) => cal.cells.find((x) => x && x.date === date);
  eq([c('2026-10-12').latest.mood, c('2026-10-12').count, c('2026-10-12').isToday, c('2026-10-12').future], ['excited', 2, true, false], '同一天取最新的那条');
  eq([c('2026-10-02').latest, c('2026-10-02').count, c('2026-10-02').day, c('2026-10-02').stage], [null, 0, 2, 'mid']);
  eq([c('2026-10-13').future, c('2026-10-31').day], [true, 31]);
  eq(J.calendar(s.journal, '2026-09', { dueDate: DUE, birthDate: null, today: '2026-10-12' }).cells.filter(Boolean).length, 30, '9 月 30 格，别的月的记录不混进来');
  const feb = J.calendar([], '2027-02', { dueDate: DUE, birthDate: '2027-01-20', today: '2027-03-01' });
  eq([feb.cells.length, feb.cells.filter(Boolean).every((x) => x.stage === 'post'), feb.days], [28, true, 0], '2027 年 2 月从周一开始、28 天');

  eq(J.streak(s.journal, '2026-10-12'), { days: 2, today: true });
  eq(J.streak(s.journal, '2026-10-13'), { days: 2, today: false }, '今天还没记时从昨天往前数');
  eq(J.streak(s.journal, '2026-10-14'), { days: 0, today: false });
  eq(J.streak(s.journal, '2026-10-01'), { days: 2, today: true }, '跨月也连着');
});

test('normalize：心情日记的清理，老数据没有这一项时为空', () => {
  const old = M.createState({ dueDate: DUE });
  delete old.journal;
  eq(M.normalize(old).journal, []);
  const raw = M.createState({ dueDate: DUE });
  raw.journal = [
    { id: 'j-1', date: '2026-10-01', time: '08:00', mood: 'calm', text: '早' },
    { id: 'j-2', date: '2026-10-03', time: '25:00', mood: 'happy', text: 42 },
    { id: 'j-1', date: '2026-10-05', time: '', mood: 'low', text: '重复的 id' },
    { id: 'j-3', date: '2026-02-30', mood: 'happy' },
    { id: 'j-4', date: '2026-10-04', mood: 'grumpy' },
    { date: '2026-10-04', mood: 'happy' },
    null,
  ];
  eq(M.normalize(raw).journal, [
    { id: 'j-2', date: '2026-10-03', time: '', mood: 'happy', text: '' },
    { id: 'j-1', date: '2026-10-01', time: '08:00', mood: 'calm', text: '早' },
  ]);
  raw.journal = 'oops';
  eq(M.normalize(raw).journal, []);
});

test('心情关怀：最近 14 天里有 5 天以上低落或焦虑才提醒，同一天只算一天', () => {
  const e = (date, mood) => ({ id: `${date}-${mood}`, date, time: '', mood, text: '' });
  const list = [e('2026-10-12', 'low'), e('2026-10-12', 'anxious'), e('2026-10-10', 'anxious'), e('2026-10-08', 'low'), e('2026-10-05', 'happy'), e('2026-10-01', 'tired'), e('2026-10-01', 'low'), e('2026-09-28', 'low')];
  eq(J.careCheck(list, '2026-10-12'), { days: 4, show: false });
  eq(J.careCheck([...list, e('2026-09-30', 'anxious')], '2026-10-12'), { days: 5, show: true });
  eq(J.careCheck(list, '2026-10-20').days, 3, '两周以前的不算');
  const four = [e('2026-10-12', 'low'), e('2026-10-10', 'low'), e('2026-10-08', 'low'), e('2026-10-06', 'low')];
  eq([J.careCheck([...four, e('2026-09-29', 'low')], '2026-10-12').show, J.careCheck([...four, e('2026-09-28', 'low')], '2026-10-12').show], [true, false],
    '13 天前（连今天正好 14 天）还算，14 天前不算');
  eq(J.careCheck([...four, e('2026-10-13', 'low')], '2026-10-12'), { days: 4, show: false }, '以后日期的记录不算');
  eq([J.CARE_DAYS, J.CARE_MIN], [14, 5]);
  const raw = M.createState({ dueDate: DUE });
  raw.prefs.moodCareHidden = '2026-10-12';
  eq(M.normalize(raw).prefs.moodCareHidden, '2026-10-12');
  raw.prefs.moodCareHidden = 'later';
  eq(M.normalize(raw).prefs.moodCareHidden, null);
});

test('normalize：首页故事卡片关掉的那一晚', () => {
  const raw = M.createState({ dueDate: DUE });
  eq(raw.prefs.storyCardHidden, null);
  raw.prefs.storyCardHidden = '2026-10-16';
  eq(M.normalize(raw).prefs.storyCardHidden, '2026-10-16');
  raw.prefs.storyCardHidden = 'tonight';
  eq(M.normalize(raw).prefs.storyCardHidden, null);
});

// ---------- 孕期食谱 ----------

const R = globalThis.Baby.recipes;
const BOOK = globalThis.Baby.recipeBook;
const MID = { stage: 'mid', sugar: false };
const dishIds = (meals) => meals.flatMap((m) => m.dishes.map((x) => (x.recipe ? x.recipe.id : null)));
const fixedMenu = (st, day) => {
  [['breakfast', 'corn-egg-soymilk'], ['lunch-main', 'tomato-egg'], ['lunch-veg', 'garlic-broccoli'], ['snack', 'fruit-plate'],
    ['dinner-main', 'steamed-bass'], ['dinner-veg', 'snow-peas'], ['dinner-soup', 'tomato-egg-soup']]
    .forEach(([key, id]) => R.place(BOOK, st, day, key, id));
  return R.menu(BOOK, st, day, MID);
};

test('食谱库：编号唯一，类别、营养和每样用料都登记过，做法和说明齐全', () => {
  const kinds = R.KINDS.map((k) => k.id);
  const tags = R.TAGS.map((t) => t.id);
  const groups = [...R.SHOP_GROUPS.map((g) => g.id), 'season'];
  const avoids = R.AVOIDS.map((a) => a.id);
  for (const [name, [group, ...rest]] of Object.entries(BOOK.pantry)) {
    ok(groups.includes(group), `${name} 的分组 ${group}`);
    rest.forEach((a) => ok(avoids.includes(a), `${name} 的忌口 ${a}`));
  }
  const seen = new Set();
  for (const r of BOOK.recipes) {
    ok(/^[a-z0-9-]{2,30}$/.test(r.id) && !seen.has(r.id), `编号 ${r.id}`);
    seen.add(r.id);
    ok(kinds.includes(r.kind), `${r.id} 的类别`);
    ok(r.name && r.why && r.steps.length && r.minutes > 0, `${r.id} 缺内容`);
    ok(r.good.length && r.good.every((g) => tags.includes(g)), `${r.id} 的营养`);
    ok(typeof r.gdm === 'boolean' && typeof r.light === 'boolean' && typeof r.tip === 'string', `${r.id} 的控糖、清淡、提示`);
    ok(!r.stages || r.stages.every((s) => ['early', 'mid', 'late', 'nursing'].includes(s)), `${r.id} 的阶段`);
    for (const [name, qty, unit] of r.items) {
      ok(BOOK.pantry[name] && BOOK.pantry[name][0] !== 'season', `${r.id} 的「${name}」没登记，或者登记成了调料`);
      ok(qty > 0 && unit, `${r.id} 的「${name}」没写多少`);
    }
    r.season.forEach((name) => ok(BOOK.pantry[name], `${r.id} 的调料「${name}」没登记`));
  }
  ok(BOOK.recipes.length >= 50, '食谱太少');
  eq(BOOK.staples.filter((s) => s[2]).length >= 2, true);
});

test('菜名前的小圆点：每样用料都有颜色，指定的两样确实是这道菜里的，每道菜都拿得到两个颜色', () => {
  const hex = /^#[0-9A-F]{6}$/;
  Object.entries(BOOK.colors).forEach(([name, c]) => ok(BOOK.pantry[name] && hex.test(c), `${name} 的颜色 ${c}`));
  for (const r of BOOK.recipes) {
    r.items.forEach(([name]) => ok(BOOK.colors[name], `${r.id} 的「${name}」没有颜色`));
    if (r.dot) {
      ok(r.dot.length === 2 && r.dot.every((n) => BOOK.colors[n] && [...r.items.map((i) => i[0]), ...r.season].includes(n)), `${r.id} 的 dot`);
    }
    const [a, b] = R.dotOf(BOOK.colors, r);
    ok(hex.test(a) && hex.test(b), `${r.id} 的小圆点 ${a} ${b}`);
  }
  eq(R.dotOf(BOOK.colors, R.find(BOOK, 'tomato-egg')), [BOOK.colors['鸡蛋'], BOOK.colors['番茄']]);
  eq(R.dotOf(BOOK.colors, R.find(BOOK, 'steamed-bass')), [BOOK.colors['鲈鱼'], BOOK.colors['葱']]);
  eq(R.dotOf(BOOK.colors, R.find(BOOK, 'kungpao-chicken')), [BOOK.colors['鸡胸肉'], BOOK.colors['干辣椒']]);
  eq(R.dotOf(BOOK.colors, R.find(BOOK, 'edamame')), [BOOK.colors['毛豆'], BOOK.colors['毛豆']]);
});

test('食谱里没有「能不能吃」标着别吃的，不放料酒；猪肝只在孕中晚期推荐，写明每周上限', () => {
  const banned = C.FOODS.filter((f) => f.level === 'no').flatMap((f) => f.name.split('、')).concat(['料酒', '醪糟', '米酒', '刺身', '温泉蛋']);
  for (const r of BOOK.recipes) {
    const names = [...r.items.map((i) => i[0]), ...r.season];
    names.forEach((n) => ok(!banned.some((b) => n.includes(b)), `${r.name} 用了「${n}」`));
    ok(!r.steps.join('').includes('料酒'), `${r.name} 的做法里有料酒`);
    if (names.some((n) => n.includes('肝'))) {
      ok(r.stages && !r.stages.includes('early'), `${r.name} 孕早期也推荐了`);
      ok(/每周/.test(r.tip), `${r.name} 没写每周吃几次`);
    }
  }
});

test('食谱够用：每个阶段只忌一样、或者血糖偏高时，每一类都还有三道以上，菜单没有空格', () => {
  for (const stage of ['early', 'mid', 'late', 'nursing']) {
    for (const avoid of [[], ...R.AVOIDS.map((a) => [a.id])]) {
      for (const sugar of [false, true]) {
        const st = { ...R.empty(), avoid };
        ok(dishIds(R.menu(BOOK, st, '2026-10-12', { stage, sugar })).every(Boolean), `${stage} 忌${avoid} 有空格`);
        for (const k of R.KINDS) {
          const n = BOOK.recipes.filter((r) => r.kind === k.id && R.fits(BOOK, r, st, stage) && (!sugar || r.gdm)).length;
          ok(n >= 3, `${stage} 忌${avoid}${sugar ? ' 控糖' : ''}：${k.name}只有 ${n} 道`);
        }
      }
    }
  }
});

test('今日菜单：同一天总是同一份、不重样，连着三个月没有哪道菜第二天又出现', () => {
  const st = R.empty();
  const a = R.menu(BOOK, st, '2026-10-12', MID);
  eq(dishIds(a), dishIds(R.menu(BOOK, st, '2026-10-12', MID)));
  eq(a.map((m) => [m.meal, m.dishes.length, Boolean(m.staple)]), [['breakfast', 1, false], ['lunch', 2, true], ['snack', 1, false], ['dinner', 3, true]]);
  let prev = [];
  for (let i = 0; i < 90; i += 1) {
    const day = D.addDays('2026-10-01', i);
    const list = dishIds(R.menu(BOOK, st, day, MID));
    ok(new Set(list).size === list.length, `${day} 有重样`);
    ok(!list.some((id) => prev.includes(id)), `${day} 和前一天有一样的菜`);
    prev = list;
  }
  const breakfasts = Array.from({ length: 30 }, (_, i) => dishIds(R.menu(BOOK, st, D.addDays('2026-10-01', i), MID))[0]);
  eq(new Set(breakfasts).size, BOOK.recipes.filter((r) => r.kind === 'breakfast').length);
});

test('今日菜单：忌口让某一类变成单数道时，孕期和哺乳期也不会有菜第二天又出现', () => {
  for (const stage of ['mid', 'nursing']) {
    for (const avoid of [[], ['seafood'], ['pork'], ['egg'], ['nuts'], ['seafood', 'spicy']]) {
      const st = { ...R.empty(), avoid };
      let prev = [];
      for (let i = 0; i < 120; i += 1) {
        const day = D.addDays('2026-09-01', i);
        const list = dishIds(R.menu(BOOK, st, day, { stage, sugar: false }));
        ok(!list.some((id) => prev.includes(id)), `${stage} 忌${avoid} ${day} 和前一天重样`);
        prev = list;
      }
    }
  }
});

test('今日菜单：按阶段和忌口挑，血糖偏高时只出控糖的，主食也跟着换', () => {
  const recipesOf = (st, ctx) => Array.from({ length: 40 }, (_, i) => R.menu(BOOK, st, D.addDays('2026-10-01', i), ctx))
    .flatMap((meals) => meals.flatMap((m) => m.dishes.map((x) => x.recipe)));
  ok(!recipesOf(R.empty(), { stage: 'early', sugar: false }).some((r) => r.id === 'liver-spinach'), '孕早期出了猪肝');
  ok(recipesOf(R.empty(), MID).some((r) => r.id === 'liver-spinach'), '孕中期也该轮到猪肝');
  const st = { ...R.empty(), avoid: ['seafood', 'spicy'] };
  ok(recipesOf(st, MID).every((r) => !R.avoidsOf(BOOK, r).has('seafood') && !R.avoidsOf(BOOK, r).has('spicy')), '出了忌口的菜');
  ok(recipesOf(R.empty(), { stage: 'mid', sugar: true }).every((r) => r.gdm), '血糖偏高时出了不控糖的');
  const staples = Array.from({ length: 10 }, (_, i) => R.menu(BOOK, R.empty(), D.addDays('2026-10-01', i), { stage: 'mid', sugar: true })[1].staple.name);
  ok(staples.every((name) => BOOK.staples.find((s) => s[0] === name)[2]), '血糖偏高时配了不控糖的主食');
});

test('哺乳期：每餐有汤，多一顿睡前加餐，一天九道不重样；20 点以后看睡前加餐；猪蹄汤只在哺乳期出', () => {
  const NURSING = { stage: 'nursing', sugar: false };
  const st = R.empty();
  const meals = R.menu(BOOK, st, '2026-10-12', NURSING);
  eq(meals.map((m) => [m.meal, m.dishes.map((x) => x.key).join()]), [
    ['breakfast', 'breakfast'], ['lunch', 'lunch-main,lunch-veg,lunch-soup'], ['snack', 'snack'],
    ['dinner', 'dinner-main,dinner-veg,dinner-soup'], ['night', 'night-snack'],
  ]);
  eq(R.menu(BOOK, st, '2026-10-12', MID).map((m) => m.meal), ['breakfast', 'lunch', 'snack', 'dinner']);
  let prev = [];
  for (let i = 0; i < 60; i += 1) {
    const list = dishIds(R.menu(BOOK, st, D.addDays('2026-10-01', i), NURSING));
    ok(list.every(Boolean) && new Set(list).size === 9 && !list.some((id) => prev.includes(id)), `${D.addDays('2026-10-01', i)} 有空格或重样`);
    prev = list;
  }
  const all = Array.from({ length: 30 }, (_, i) => dishIds(R.menu(BOOK, st, D.addDays('2026-10-01', i), NURSING))).flat();
  ok(all.includes('peanut-trotter-soup') && all.includes('liver-spinach'), '哺乳期会轮到猪蹄汤和猪肝');
  ok(!Array.from({ length: 30 }, (_, i) => dishIds(R.menu(BOOK, st, D.addDays('2026-10-01', i), MID))).flat().includes('peanut-trotter-soup'), '孕期不出猪蹄汤');
  eq([R.slotsFor('soup').map((x) => x.key), R.slotsFor('soup', NURSING).map((x) => x.key), R.slotsFor('snack', NURSING).map((x) => x.key)],
    [['dinner-soup'], ['lunch-soup', 'dinner-soup'], ['snack', 'night-snack']]);
  const before = dishIds(meals);
  const soup = R.swap(BOOK, st, '2026-10-12', 'lunch-soup', NURSING);
  ok(soup && soup.kind === 'soup' && soup.id !== before[3] && soup.id !== before[7], '换午餐的汤');
  eq(R.swap(BOOK, st, '2026-10-12', 'lunch-soup', MID), null);
  eq([19, 20, 22, 23].map((h) => R.nextMeal(h, 'nursing')), [
    { meal: 'dinner', tomorrow: false }, { meal: 'night', tomorrow: false }, { meal: 'night', tomorrow: false }, { meal: 'breakfast', tomorrow: true },
  ]);
  ok(BOOK.tips.nursing && BOOK.tips.confinement && BOOK.tips.firstDays, '哺乳期的提示');
});

test('换一道：换成同一类的另一道，别的格子不动，换过的记住；一直换会轮回来', () => {
  const st = R.empty();
  const day = '2026-10-12';
  const before = dishIds(R.menu(BOOK, st, day, MID));
  const next = R.swap(BOOK, st, day, 'lunch-main', MID);
  const after = dishIds(R.menu(BOOK, st, day, MID));
  ok(next && next.kind === 'main' && next.id !== before[1], '没换成另一道主菜');
  eq(after, before.map((id, i) => (i === 1 ? next.id : id)));
  eq(st.days, { [day]: { 'lunch-main': next.id } });
  const n = BOOK.recipes.filter((r) => r.kind === 'main' && R.fits(BOOK, r, st, 'mid')).length;
  const seen = new Set([before[1], next.id]);
  for (let i = 0; i < n - 3; i += 1) seen.add(R.swap(BOOK, st, day, 'lunch-main', MID).id);
  eq([seen.size, seen.has(after[4])], [n - 1, false]);
  eq(R.swap(BOOK, st, day, 'lunch-main', MID).id, before[1]);
  eq(dishIds(R.menu(BOOK, st, '2026-10-13', MID)), dishIds(R.menu(BOOK, R.empty(), '2026-10-13', MID)));
  eq(R.swap(BOOK, st, day, 'nope', MID), null);
});

test('忌口很多时：主菜用豆腐这类顶上，没得换时换一道返回 null', () => {
  const st = { ...R.empty(), avoid: ['seafood', 'poultry', 'pork', 'beef-lamb', 'organ', 'egg'] };
  const meals = R.menu(BOOK, st, '2026-10-12', MID);
  const mains = [meals[1].dishes[0].recipe, meals[3].dishes[0].recipe];
  ok(mains.every((r) => r && r.good.includes('protein')), '主菜没有蛋白质');
  eq(R.swap(BOOK, st, '2026-10-12', 'lunch-main', MID), null);
});

test('从全部食谱放进菜单：只能放进同一类的格子，别的格子里放过的让出来；后来忌口了就重新轮', () => {
  const st = R.empty();
  const day = '2026-10-12';
  eq(R.place(BOOK, st, day, 'lunch-main', 'garlic-broccoli'), null);
  eq(R.place(BOOK, st, day, 'dinner-main', 'steamed-bass').id, 'steamed-bass');
  R.place(BOOK, st, day, 'lunch-main', 'steamed-bass');
  eq(st.days[day], { 'lunch-main': 'steamed-bass' });
  const list = dishIds(R.menu(BOOK, st, day, MID));
  ok(list[1] === 'steamed-bass' && list[4] && list[4] !== 'steamed-bass', '放进去的不对');
  eq(R.slotsFor('main').map((s) => s.key), ['lunch-main', 'dinner-main']);
  eq(R.toggleAvoid(st, 'seafood'), true);
  ok(dishIds(R.menu(BOOK, st, day, MID))[1] !== 'steamed-bass', '忌口了还在');
  eq([R.toggleAvoid(st, 'spicy'), R.toggleAvoid(st, 'seafood'), R.toggleAvoid(st, 'chocolate'), st.avoid], [true, false, false, ['spicy']]);
});

test('买菜清单：用料按名字合起来、分好组，调料单列；勾过的按天记住，发给家人的只列没买的', () => {
  const st = R.empty();
  const day = '2026-10-12';
  const meals = fixedMenu(st, day);
  const list = R.shopping(BOOK, meals, st, day);
  const item = (l, name) => l.groups.flatMap((g) => g.items).find((i) => i.name === name);
  eq(item(list, '鸡蛋').amount, '7 个');
  eq(item(list, '鸡蛋').dishes, ['蒸玉米配鸡蛋豆浆', '番茄炒蛋', '番茄蛋花汤']);
  eq(item(list, '番茄').amount, '4 个');
  eq(item(list, '鲈鱼').amount, '1 条（约 500 克）');
  eq(item(list, '胡萝卜').amount, '半根');
  eq(list.groups.map((g) => g.id), ['veg', 'fruit', 'fish', 'dairy']);
  ok(list.season.includes('葱') && !item(list, '盐'), '调料没单列');
  eq([list.total, list.done], [list.groups.flatMap((g) => g.items).length, 0]);
  eq(R.toggleBought(st, day, '鸡蛋'), true);
  const ticked = R.shopping(BOOK, meals, st, day);
  eq([ticked.done, item(ticked, '鸡蛋').bought, st.bought], [1, true, { [day]: ['鸡蛋'] }]);
  eq(R.shopping(BOOK, meals, st, '2026-10-13').done, 0);
  const text = R.shoppingText(ticked, '买菜清单');
  ok(text.startsWith('买菜清单\n') && text.includes('番茄 4 个') && !text.includes('鸡蛋') && text.includes('调料（家里没有的再买）'), text);
  R.toggleBought(st, day, '鸡蛋');
  eq(st.bought, {});
  eq(R.coverage(meals).map((t) => t.id), ['protein', 'folate', 'dha', 'fiber']);
});

test('全部食谱：按类别、营养、收藏、控糖和关键词筛，忌口的和这个阶段先不吃的藏起来并数出来', () => {
  const st = R.empty();
  const offStage = (stage) => BOOK.recipes.filter((r) => r.stages && !r.stages.includes(stage)).length;
  eq([R.library(BOOK, st, 'mid').list.length, R.library(BOOK, st, 'mid').hidden], [BOOK.recipes.length - offStage('mid'), offStage('mid')]);
  eq([R.library(BOOK, st, 'early').hidden, R.library(BOOK, st, 'nursing').hidden], [offStage('early'), offStage('nursing')]);
  ok(offStage('early') === 2 && offStage('nursing') === 0, '孕早期藏猪肝和猪蹄汤，哺乳期都能吃');
  ok(R.library(BOOK, st, 'mid', { kind: 'soup' }).list.every((r) => r.kind === 'soup'), '类别');
  ok(R.library(BOOK, st, 'mid', { tag: 'iron' }).list.every((r) => r.good.includes('iron')), '营养');
  ok(R.library(BOOK, st, 'mid', { only: 'gdm' }).list.every((r) => r.gdm), '控糖');
  const tomato = R.library(BOOK, st, 'mid', { query: '番茄' }).list.map((r) => r.id);
  ok(tomato.includes('tomato-beef') && tomato.includes('egg-sandwich'), '按用料搜');
  eq(R.toggleFavorite(st, 'tomato-egg'), true);
  eq(R.library(BOOK, st, 'mid', { only: 'favorites' }).list.map((r) => r.id), ['tomato-egg']);
  st.avoid = ['seafood'];
  const sea = R.library(BOOK, st, 'mid');
  ok(sea.hidden > 0 && sea.list.every((r) => !R.avoidsOf(BOOK, r).has('seafood')), '忌口');
});

test('孕期阶段、现在看哪一顿、用料的写法', () => {
  eq([0, 97, 98, 195, 196, 300].map(R.stageOf), ['early', 'early', 'mid', 'mid', 'late', 'late']);
  eq([2, 9, 10, 13, 16, 20, 21, 23].map((h) => R.nextMeal(h)), [
    { meal: 'breakfast', tomorrow: false }, { meal: 'breakfast', tomorrow: false }, { meal: 'lunch', tomorrow: false },
    { meal: 'lunch', tomorrow: false }, { meal: 'snack', tomorrow: false }, { meal: 'dinner', tomorrow: false },
    { meal: 'breakfast', tomorrow: true }, { meal: 'breakfast', tomorrow: true },
  ]);
  eq([R.itemText(['鲈鱼', 1, '条', '约 500 克']), R.itemText(['胡萝卜', 0.5, '根']), R.itemText(['牛奶', 400, '毫升'])],
    ['1 条（约 500 克）', '半根', '400 毫升']);
});

test('normalize：食谱的记录，老数据没有这一项时为空，乱数据清理掉，只留最近 14 天', () => {
  const old = M.createState({ dueDate: DUE });
  eq(old.meals, R.empty());
  delete old.meals;
  eq(M.normalize(old).meals, R.empty());
  const raw = M.createState({ dueDate: DUE });
  raw.meals = {
    days: { '2026-10-12': { 'lunch-main': 'tomato-egg', nope: 'oat-milk', snack: 'BAD ID' }, oops: { breakfast: 'oat-milk' }, '2026-10-13': {} },
    favorites: ['tomato-egg', 'tomato-egg', 42, 'steamed-bass'],
    avoid: ['spicy', 'seafood', 'chocolate'],
    bought: { '2026-10-12': ['鸡蛋', '鸡蛋', '', 7], '2026-02-30': ['番茄'] },
  };
  eq(M.normalize(raw).meals, {
    days: { '2026-10-12': { 'lunch-main': 'tomato-egg' } },
    favorites: ['tomato-egg', 'steamed-bass'],
    avoid: ['seafood', 'spicy'],
    bought: { '2026-10-12': ['鸡蛋'] },
  });
  raw.meals = { days: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [D.addDays('2026-10-01', i), { breakfast: 'oat-milk' }])) };
  const days = Object.keys(M.normalize(raw).meals.days);
  eq([days.length, days.includes('2026-10-20'), days.includes('2026-10-06')], [14, true, false]);
  raw.meals = 'oops';
  eq(M.normalize(raw).meals, R.empty());
});

// ---------- 宝宝成长 ----------

const Bb = globalThis.Baby.baby;
const BOOKB = globalThis.Baby.babyBook;
const FOOD = globalThis.Baby.babyFood;
const STD = globalThis.Baby.growthStandard;
const tAt = (date, time) => Bb.msAt(date, time);
const MINUTE = 60000;
const newborn = (birthDate = '2026-08-15', sex = 'girl') => Bb.born({ name: '豆豆', sex, birthDate, birthTime: '06:30', weight: '3.2', length: '50', head: '' });

test('宝宝年龄：满月按日子算，月底出生的按月底算', () => {
  eq([Bb.addMonths('2026-01-31', 1), Bb.addMonths('2026-03-31', -1), Bb.addMonths('2026-11-15', 3)], ['2026-02-28', '2026-02-28', '2027-02-15']);
  eq(Bb.ageOf('2026-08-15', '2026-08-15'), { days: 0, months: 0, rest: 0 });
  eq(Bb.ageOf('2026-08-15', '2026-10-12'), { days: 58, months: 1, rest: 27 });
  eq(Bb.ageOf('2026-01-31', '2026-02-28'), { days: 28, months: 1, rest: 0 });
  eq(Bb.ageOf('2025-07-01', '2026-10-12').months, 15);
  eq(['2026-10-12', '2026-11-20', '2027-10-15'].map((d) => Bb.ageText(Bb.ageOf('2026-10-02', d))), ['10 天', '1 个月 18 天', '1 岁']);
  eq([0, 2, 18, 24, 48, 72].map(Bb.monthsText), ['出生', '2 月龄', '18 月龄', '2 岁', '4 岁', '6 岁']);
});

test('宝宝出生：表单校验，出生那天量的数记进成长档案，体重可以写斤', () => {
  const f = { name: '豆豆', sex: 'boy', birthDate: '2026-10-10', birthTime: '', weight: '6.6斤', length: '50', head: '34' };
  eq(zh(Bb.birthError({ ...f, sex: '' }, '2026-10-12', DUE)), '选一下是男宝还是女宝');
  eq(zh(Bb.birthError({ ...f, birthDate: '2026-10-13' }, '2026-10-12', DUE)), '出生日期不能晚于今天');
  eq(zh(Bb.birthError({ ...f, birthDate: '2026-01-01' }, '2026-10-12', DUE)), '出生日期离预产期太远了，再确认一下？');
  eq(zh(Bb.birthError({ ...f, weight: '30' }, '2026-10-12', DUE)), '出生体重填 0.5–6.5 kg 之间的数');
  eq(zh(Bb.birthError({ ...f, head: '60' }, '2026-10-12', DUE)), '出生头围填 20–45 cm 之间的数');
  eq(Bb.birthError(f, '2026-10-12', DUE), null);
  const b = Bb.born(f);
  eq([b.name, b.sex, b.growth], ['豆豆', 'boy', [{ date: '2026-10-10', weight: 3.3, length: 50, head: 34 }]]);
  Bb.updateBirth(b, { ...f, birthDate: '2026-10-09', weight: '3.4', head: '' });
  eq(b.growth, [{ date: '2026-10-09', weight: 3.4, length: 50, head: null }]);
});

test('亲喂计时：左右分开记，换边接着算，喂完了收尾；正在喂时算上这一段', () => {
  const b = newborn();
  const t0 = tAt('2026-10-12', '08:00');
  const e = Bb.startBreast(b, 'left', t0);
  eq(Bb.breastSeconds(e, t0 + 3 * MINUTE), { left: 180, right: 0 });
  eq(Bb.startBreast(b, 'right', t0 + 5 * MINUTE), e);
  eq(Bb.breastSeconds(e, t0 + 7 * MINUTE), { left: 300, right: 120 });
  eq(Bb.startBreast(b, 'right', t0 + 8 * MINUTE).side, 'right');
  const done = Bb.stopBreast(b, t0 + 12 * MINUTE);
  eq([done.left, done.right, done.end, done.side, Bb.running(b, 'breast')], [300, 420, t0 + 12 * MINUTE, null, null]);
  eq(Bb.stopBreast(b, t0 + 13 * MINUTE), null);
  eq(Bb.startBreast(b, 'middle', t0), null);
});

test('睡觉：开始和醒来，跨过半夜的分到两天；当天的小结', () => {
  const b = newborn();
  Bb.startSleep(b, tAt('2026-10-11', '23:00'));
  eq(Bb.startSleep(b, tAt('2026-10-11', '23:30')).start, tAt('2026-10-11', '23:00'));
  Bb.stopSleep(b, tAt('2026-10-12', '02:00'));
  Bb.startBreast(b, 'left', tAt('2026-10-12', '06:00'));
  Bb.stopBreast(b, tAt('2026-10-12', '06:20'));
  Bb.addLog(b, Bb.readLog('bottle', { date: '2026-10-12', time: '09:00', ml: '90', milk: 'formula' }, tAt('2026-10-12', '12:00')));
  Bb.quickDiaper(b, 'pee', tAt('2026-10-12', '07:00'));
  Bb.quickDiaper(b, 'both', tAt('2026-10-12', '10:00'));
  Bb.startSleep(b, tAt('2026-10-12', '11:00'));
  const now = tAt('2026-10-12', '11:30');
  const s = Bb.daySummary(b, '2026-10-12', now);
  eq([s.feeds, s.breastMin, s.bottleMl, s.sleepMin, s.diapers, s.pee, s.poo, s.lastFeed], [2, 20, 90, 150, 2, 2, 1, tAt('2026-10-12', '09:00')]);
  eq(Bb.daySummary(b, '2026-10-11', now).sleepMin, 60);
  eq(s.logs.map((l) => l.type), ['sleep', 'diaper', 'bottle', 'diaper', 'breast']);
});

test('补记和修改：每种记录的校验，睡到第二天早上的按第二天算，改了重新排序', () => {
  const now = tAt('2026-10-12', '12:00');
  const r = (type, f) => Bb.readLog(type, { date: '2026-10-12', time: '08:00', ...f }, now);
  eq(zh(r('breast', { left: '', right: '' }).error), '两边一共喂了几分钟？填 1–120 之间的数');
  eq([r('breast', { left: '8', right: '6' }).left, r('breast', { left: '8', right: '6' }).end], [480, tAt('2026-10-12', '08:14')]);
  eq(zh(r('bottle', { ml: '1000' }).error), '喝了多少毫升？填 5–500 之间的数');
  eq(zh(r('food', { text: ' ' }).error), '吃了什么？写一下');
  eq(zh(r('diaper', {}).error), '选一下是尿了还是便了');
  eq(zh(r('temp', { value: '45' }).error), '体温填 34–43 之间的数，例如 36.8');
  eq(zh(r('med', { name: '' }).error), '吃的什么药？写一下名字');
  eq(Bb.readLog('sleep', { date: '2026-10-11', time: '22:00', endTime: '06:30' }, now).end, tAt('2026-10-12', '06:30'));
  eq(zh(Bb.readLog('sleep', { date: '2026-10-12', time: '11:00', endTime: '12:30' }, now).error), '醒来的时间不能晚于现在');
  eq(zh(r('bottle', { time: '13:00', ml: '60' }).error), '时间不能晚于现在');
  eq(r('diaper', { poo: true, color: 'white' }).color, 'white');
  const b = newborn();
  const a = Bb.addLog(b, r('diaper', { pee: true }));
  Bb.addLog(b, r('bottle', { time: '09:00', ml: '60' }));
  Bb.updateLog(b, a.id, r('diaper', { time: '10:00', poo: true }));
  eq(b.logs.map((l) => l.type), ['bottle', 'diaper']);
  const gone = Bb.removeLog(b, a.id);
  eq(b.logs.length, 1);
  Bb.restoreLog(b, gone);
  eq(b.logs.map((l) => l.id).includes(a.id), true);
  const running = Bb.startSleep(b, tAt('2026-10-12', '11:00'));
  Bb.updateLog(b, running.id, { note: '抱着睡的' });
  eq([running.end, running.note], [null, '抱着睡的']);
});

test('normalize：宝宝的数据，老数据没有宝宝时是 null，乱数据清理掉，多出来的计时收尾', () => {
  const old = M.createState({ dueDate: DUE });
  eq(old.baby, null);
  delete old.baby;
  eq(M.normalize(old).baby, null);
  const raw = M.createState({ dueDate: DUE });
  raw.baby = {
    ...newborn(),
    sex: 'alien',
    logs: [
      { id: 'a-1', type: 'breast', start: tAt('2026-10-12', '08:00'), end: null, left: 60, right: 0, side: 'left', since: tAt('2026-10-12', '08:01') },
      { id: 'a-2', type: 'breast', start: tAt('2026-10-12', '09:00'), end: null, left: 0, right: 0, side: 'right', since: tAt('2026-10-12', '09:00') },
      { id: 'a-3', type: 'bottle', start: tAt('2026-10-12', '10:00'), ml: 9000 },
      { id: 'a-4', type: 'diaper', start: tAt('2026-10-12', '10:30'), pee: false, poo: false },
      { id: 'a-5', type: 'teleport', start: tAt('2026-10-12', '11:00') },
      { id: 'a-6', type: 'temp', start: tAt('2026-10-12', '11:00'), value: '37.84', site: 'mouth' },
      { id: 'a-6', type: 'med', start: tAt('2026-10-12', '11:10'), name: '重复的 id' },
      null,
    ],
    growth: [{ date: '2026-09-15', weight: '4.1' }, { date: '2026-09-15', weight: '4.3' }, { date: 'nope', weight: 4 }, { date: '2026-10-01', weight: 99 }],
    vaccines: { 'hepb-1': { done: '2026-08-15' }, 'BAD ID': { done: '2026-08-15' }, 'bcg': { booked: 'soon' } },
    exams: { visit: { done: '2026-08-20' }, 'BAD ID': { done: '2026-08-20' }, m3: { booked: 'nope' }, m6: 'yes' },
    milestones: { smile: '2026-10-01', head: 'yesterday' },
    tried: { 猪肉: '2026-10-01', '': '2026-10-01' },
  };
  const b = M.normalize(raw).baby;
  eq(b.sex, 'boy');
  eq(b.logs.map((l) => l.id), ['a-1', 'a-2', 'a-6']);
  eq(b.logs.filter((l) => l.type === 'breast').map((l) => l.end == null), [false, true]);
  eq([b.logs[0].end, b.logs[2].value, b.logs[2].site], [tAt('2026-10-12', '08:00') + 60000, 37.8, 'armpit']);
  eq(b.growth.map((g) => [g.date, g.weight]), [['2026-09-15', 4.3]]);
  eq([b.vaccines, b.milestones, b.tried], [{ 'hepb-1': { done: '2026-08-15', booked: null } }, { smile: '2026-10-01' }, { 猪肉: '2026-10-01' }]);
  eq(b.exams, { visit: { done: '2026-08-20', booked: null } });
  const noExams = { ...newborn() };
  delete noExams.exams;
  eq(Bb.normalize(noExams).exams, {}, '老数据没有体检记录');
  raw.baby = { name: '没有生日' };
  eq(M.normalize(raw).baby, null);
});

test('生长曲线：WHO 的中位数对得上，在中位数上是第 50 百分位，偏高偏低按 P3 / P97 分', () => {
  eq([STD.days[0], STD.days[STD.days.length - 1], STD.days.length], [0, 730, 106]);
  ok(Math.abs(Bb.lmsAt(STD, 'weight', 'boy', 0)[1] - 3.3464) < 1e-9, '男宝出生体重中位数');
  ok(Math.abs(Bb.valueAt(STD, 'weight', 'girl', 365, 0) - 8.95) < 0.1, '女宝一岁体重中位数约 8.9 kg');
  ok(Math.abs(Bb.valueAt(STD, 'length', 'boy', 365, 0) - 75.7) < 0.2, '男宝一岁身长中位数约 75.7 cm');
  const mid = Bb.valueAt(STD, 'head', 'girl', 100, 0);
  ok(Math.abs(Bb.zScore(STD, 'head', 'girl', 100, mid)) < 1e-9, '中位数的 z 是 0');
  eq([Bb.percentile(0), Bb.percentile(1.881), Bb.percentile(-1.881), Bb.percentile(5)], [50, 97, 3, 99]);
  eq([Bb.growthLevel(-2), Bb.growthLevel(0.5), Bb.growthLevel(2.1)], ['low', 'ok', 'high']);
  ok(Math.abs(Bb.normalCdf(1.96) - 0.975) < 1e-4, 'normalCdf');
  eq([Bb.lmsAt(STD, 'weight', 'boy', -1), Bb.lmsAt(STD, 'weight', 'boy', 800), Bb.zScore(STD, 'weight', 'boy', 800, 12)], [null, null, null]);
  const c = Bb.curves(STD, 'weight', 'boy', 100);
  eq([c.map((x) => x.label), c[0].points[c[0].points.length - 1][0]], [['P3', 'P15', 'P50', 'P85', 'P97'], 100]);
  ok(c[0].points.every((p, i) => p[1] < c[4].points[i][1]), 'P3 在 P97 下面');
});

test('成长档案：同一天只留一条，带上几天大和百分位；日期和数值的校验', () => {
  const b = newborn('2026-08-15', 'boy');
  eq(zh(Bb.growthError(b, { date: '2026-08-01', weight: '4' }, '2026-10-12')), '日期不能早于出生那天');
  eq(zh(Bb.growthError(b, { date: '2026-10-12' }, '2026-10-12')), '体重、身长、头围至少填一样');
  eq(zh(Bb.growthError(b, { date: '2026-10-12', length: '300' }, '2026-10-12')), '身长填 30–130 cm 之间的数');
  eq(Bb.setGrowth(b, { date: '2026-09-15', weight: '4.4', length: '55' }), null);
  eq(Bb.setGrowth(b, { date: '2026-09-15', weight: '4.5', length: '55.5' }).weight, 4.4);
  const rows = Bb.growthRows(b, STD);
  eq([rows.length, rows[1].day, rows[1].weight], [2, 31, 4.5]);
  ok(rows[1].z.weight > -1 && rows[1].z.weight < 1 && rows[1].z.head === null, '一个月 4.5 kg 在正常范围');
  eq(Bb.removeGrowth(b, '2026-09-15').length, 55.5);
});

test('疫苗：按月龄算日子，到了可以打、两周内、过了建议时间；约好的日子提醒，打完的不再提醒', () => {
  eq(BOOKB.vaccines.map((v) => v[0]).length, new Set(BOOKB.vaccines.map((v) => v[0])).size);
  eq(BOOKB.vaccines.filter((v) => v[0].startsWith('dtap')).map((v) => v[3]), [2, 4, 6, 18, 72]);
  const b = newborn('2026-01-15');
  let rows = Bb.vaccineRows(b, BOOKB, '2026-03-20');
  const row = (id) => rows.find((r) => r.id === id);
  eq([row('hepb-1').status, row('ipv-1').due, row('ipv-1').status, row('ipv-2').status, row('bcg').deadline], ['due', '2026-03-15', 'due', 'later', '2026-04-15']);
  eq([row('mmr-1').when, row('jel-2').when, row('dtap-5').when], ['8 月龄', '2 岁', '6 岁']);
  rows = Bb.vaccineRows(b, BOOKB, '2026-04-05');
  eq([row('ipv-2').status, row('bcg').status], ['soon', 'due']);
  rows = Bb.vaccineRows(b, BOOKB, '2026-04-20');
  eq(row('bcg').status, 'late');
  Bb.setVaccine(b, 'hepb-1', { done: '2026-01-15' });
  Bb.setVaccine(b, 'bcg', { done: '2026-01-16' });
  Bb.setVaccine(b, 'hepb-2', { done: '2026-02-15' });
  Bb.setVaccine(b, 'ipv-1', { booked: '2026-04-21' });
  rows = Bb.vaccineRows(b, BOOKB, '2026-04-20');
  eq([row('bcg').status, Bb.nextVaccine(rows).id], ['done', 'dtap-1']);
  eq(Bb.vaccineReminders(rows, '2026-04-20').map((r) => r.id), ['ipv-1']);
  eq(row('bcg').status, 'done');
  Bb.setVaccine(b, 'bcg', { done: null });
  rows = Bb.vaccineRows(b, BOOKB, '2026-04-20');
  eq([row('bcg').status, Bb.nextVaccine(rows).id], ['late', 'dtap-1'], '过了建议时间的卡介苗另外提醒，不算「下一针」');
  Bb.setVaccine(b, 'bcg', { done: '2026-01-16' });
  rows = Bb.vaccineRows(b, BOOKB, '2026-04-20');
  Bb.setVaccine(b, 'ipv-1', { done: '2026-04-21', booked: null });
  eq(b.vaccines['ipv-1'], { done: '2026-04-21', booked: null });
  Bb.setVaccine(b, 'ipv-1', { done: null });
  eq(b.vaccines['ipv-1'], undefined);
  const extra = Bb.addExtraVaccine(b, { name: '13 价肺炎', date: '2026-03-15', done: true });
  eq([b.extraVaccines.length, extra.done], [1, true]);
  const ev = Cal.vaccineEvent({ ...row('ipv-2'), booked: null }, '豆豆');
  ok(ev.title === '打疫苗 · 脊灰灭活疫苗第 2 剂' && ev.date === '2026-04-15' && /豆豆3 月龄可以打/.test(ev.description), JSON.stringify(ev));
  ok(Cal.build([ev], new Date(Date.UTC(2026, 3, 1))).includes('X-WR-CALNAME:疫苗接种') === false, '默认名字');
  ok(Cal.build([ev], new Date(Date.UTC(2026, 3, 1)), '疫苗接种').includes('X-WR-CALNAME:疫苗接种'), '日历名字');
});

test('儿保体检：产后访视和 42 天检查按天算，之后按月龄到第 29 天；做过了、过了时间、两周内，约好的提醒', () => {
  eq(BOOKB.exams.map((e) => e.id), ['visit', 'd42', 'm3', 'm6', 'm8', 'm12', 'm18', 'm24', 'm30', 'm36']);
  ok(BOOKB.exams.every((e) => e.name && e.items.length && (e.days ? e.days[0] < e.days[1] : e.watch.length === 4)), '每次都有名字和查什么，按月龄的有 4 条要留意');
  const has = (re) => BOOKB.exams.filter((e) => e.items.some((t) => re.test(t))).map((e) => e.id);
  eq([has(/^听力筛查$/), has(/^血常规/)], [['m6', 'm12', 'm24', 'm36'], ['m6', 'm18', 'm30']], '听力 6、12、24、36 月龄，血常规 6～8、18、30 月龄');
  const b = newborn('2026-01-15');
  let rows = Bb.examRows(b, BOOKB, '2026-01-16');
  const row = (id) => rows.find((r) => r.id === id);
  eq([row('visit').from, row('visit').to, row('visit').status, row('visit').who], ['2026-01-18', '2026-02-05', 'soon', 'both']);
  eq([row('d42').from, row('d42').to, row('d42').status], ['2026-02-26', '2026-03-12', 'later']);
  eq([row('m3').from, row('m3').to, row('m3').where, row('m3').who], ['2026-04-15', '2026-05-14', BOOKB.examWhere, 'baby']);
  rows = Bb.examRows(b, BOOKB, '2026-03-01');
  eq([row('visit').status, row('d42').status, Bb.nextExam(rows).id, Bb.examReminders(rows, '2026-03-01')], ['late', 'due', 'd42', []]);
  Bb.setExam(b, 'd42', { booked: '2026-03-02' });
  rows = Bb.examRows(b, BOOKB, '2026-03-01');
  eq(Bb.examReminders(rows, '2026-03-01').map((r) => r.id), ['d42'], '明天约了');
  eq(Bb.examReminders(Bb.examRows(b, BOOKB, '2026-04-15'), '2026-04-15').map((r) => r.id), ['m3'], '没约的：窗口开始那天提醒，和疫苗一样');
  const before = Bb.markPastExams(b, BOOKB, '2026-03-01');
  eq([b.exams.visit, b.exams.d42, before.visit], [{ done: '2026-01-18', booked: null }, { done: null, booked: '2026-03-02' }, undefined], '过了时间的记成做过了，约好的不动');
  Bb.setExam(b, 'd42', { done: '2026-03-02', booked: null });
  rows = Bb.examRows(b, BOOKB, '2026-03-05');
  eq([row('d42').status, Bb.nextExam(rows).id, Bb.examReminders(rows, '2026-03-05')], ['done', 'm3', []]);
  const ev = Cal.examEvent(row('m3'), '豆豆');
  ok(ev.title === '体检 · 3 个月体检' && ev.date === '2026-04-15' && /豆豆从这天起可以去3 个月体检，5月14日前/.test(ev.description) && /社区卫生服务中心的儿保门诊/.test(ev.description), JSON.stringify(ev));
  ok(/妈妈和宝宝约好了产后 42 天检查/.test(Cal.examEvent({ ...row('d42'), booked: '2026-03-02' }).description));
  Bb.setExam(b, 'd42', { done: null });
  eq(b.exams.d42, undefined);
});

test('导出到日历的疫苗和体检：约的日子没过按约的，过了或没约的放在可以去的那天，那天过了放今天', () => {
  const b = newborn('2026-01-15');
  const today = '2026-04-20';
  Bb.setVaccine(b, 'hepb-1', { done: '2026-01-15' });
  Bb.setVaccine(b, 'ipv-1', { booked: '2026-04-22' });
  Bb.setVaccine(b, 'hepb-2', { booked: '2026-04-01' });
  const vx = Bb.calendarVaccines(b, BOOKB, today);
  const v = (id) => vx.find((r) => r.id === id);
  ok(!v('hepb-1'), '打完的不导出');
  eq([v('ipv-1').booked, v('hepb-2').booked, v('hepb-2').due], ['2026-04-22', null, today], '约的日子没过按约的；约的日子过了：放今天');
  eq([v('bcg').status, v('bcg').due], ['late', today], '过了建议时间的疫苗还要补打：照样导出，放今天');
  ok(vx.every((r) => r.booked ? r.booked >= today : r.due >= today), '没有已经过去的日子');
  const ex = Bb.calendarExams(b, BOOKB, today);
  const e = (id) => ex.find((r) => r.id === id);
  ok(!e('visit') && !e('d42'), '过了窗口的体检不导出');
  eq([e('m3').from, e('m6').from], [today, '2026-07-15'], '窗口开着没约的放今天，还没到的按窗口开始那天');
});

test('宝宝的系统通知：约好的疫苗、体检，当天 7 点后、前一天 18 点后各一次，不重复', () => {
  const b = newborn('2026-01-15');
  Bb.setVaccine(b, 'ipv-1', { booked: '2026-04-21' });
  Bb.setExam(b, 'm3', { booked: '2026-04-20' });
  const notified = {};
  eq(Bb.pendingNotifications(b, BOOKB, '2026-04-20', 6, notified), [], '7 点前不弹');
  const morning = Bb.pendingNotifications(b, BOOKB, '2026-04-20', 7, notified);
  eq(morning.map((n) => n.title), ['今天体检：3 个月体检'], '当天 7 点后：今天的体检');
  const evening = Bb.pendingNotifications(b, BOOKB, '2026-04-20', 18, notified);
  eq(evening.map((n) => n.title), ['明天打疫苗：脊灰灭活疫苗第 1 剂', '今天体检：3 个月体检'], '18 点后：明天的疫苗也弹');
  ok(/预防接种证/.test(evening[0].body) && evening[1].body === BOOKB.examWhere, '说明写带什么、去哪');
  evening.forEach((n) => { notified[n.key] = '2026-04-20'; });
  eq(Bb.pendingNotifications(b, BOOKB, '2026-04-20', 21, notified), [], '弹过的不再弹');
  Bb.setVaccine(b, 'ipv-1', { done: '2026-04-20' });
  eq(Bb.pendingNotifications(b, BOOKB, '2026-04-21', 8, {}), [], '打完了、没约的都不弹');
});

test('宝宝的体重、身长、头围：和孕期体重一样只认普通小数，单位只认这一项的', () => {
  const p = Bb.parseMetric;
  eq([p('weight', '3.25'), p('weight', '3.25kg'), p('weight', '6.5斤'), p('weight', '3，2'), p('weight', 3.256)], [3.25, 3.25, 3.25, 3.2, 3.26], '能认的写法');
  eq([p('weight', '1e1'), p('weight', '0x10'), p('weight', '3.256'), p('weight', '3cm'), p('weight', '斤'), p('weight', 'abc斤')], [null, null, null, null, null, null], '科学计数、十六进制、三位小数、体重写 cm、斤前面没数都不认');
  eq([p('length', '50.5cm'), p('length', '50厘米'), p('head', '35'), p('length', '50kg')], [50.5, 50, 35, null], '身长头围只认 cm');
  eq([M.parseKg('1e1'), M.parseKg('3.256'), M.parseKg('104斤')], [null, null, 52], '孕期体重同一套规则');
});

test('尿布颜色：记的时候和读出来时同一个规则，存下去的就是读回来的', () => {
  const read = (color, poo = true) => Bb.readLog('diaper', { date: '2026-04-20', time: '09:00', pee: !poo, poo, color }, tAt('2026-04-20', '12:00'));
  eq([read('yellow').color, read('Yellow!').color, read('<b>x</b>').color, read('green', false).color], ['yellow', '', '', ''], '不像编号的不收；没大便不记颜色');
  const b = newborn('2026-01-15');
  Bb.addLog(b, read('<script>'));
  const back = Bb.normalize(JSON.parse(JSON.stringify(b)), '2026-04-20');
  eq(back.logs[0].color, b.logs[0].color, '读回来和存下去的一样');
});

test('生长记录撤销：放回去按日期排好，同一天的换成原来那条', () => {
  const b = newborn('2026-01-15');
  Bb.setGrowth(b, { date: '2026-02-15', weight: '4.2' });
  Bb.setGrowth(b, { date: '2026-03-15', weight: '5.1' });
  const removed = Bb.removeGrowth(b, '2026-02-15');
  Bb.restoreGrowth(b, removed);
  eq(b.growth.map((g) => g.date), ['2026-01-15', '2026-02-15', '2026-03-15'].filter((d) => b.growth.some((g) => g.date === d)));
  ok(b.growth.findIndex((g) => g.date === '2026-02-15') < b.growth.findIndex((g) => g.date === '2026-03-15'), '按日期排好');
  Bb.restoreGrowth(b, { ...removed, weight: 4.3 });
  eq(b.growth.filter((g) => g.date === '2026-02-15').map((g) => g.weight), [4.3], '同一天只留一条');
});

test('夏令时那天（23 或 25 小时）：按天算的睡觉、汇总都按真实的时长（run.sh 会在伦敦时区再跑一遍）', () => {
  const b = newborn('2026-09-01');
  const MIN = 60000;
  // 欧洲 2026-10-25 凌晨拨回一小时（这天 25 小时），2026-03-29 拨快一小时（这天 23 小时）；在不用夏令时的时区都是 24 小时
  const dayLen = (iso) => (Bb.dayStart(D.addDays(iso, 1)) - Bb.dayStart(iso)) / MIN;
  ok([dayLen('2026-10-25'), dayLen('2026-03-29')].every((n) => [23 * 60, 24 * 60, 25 * 60].includes(n)), '一天是 23、24 或 25 小时');
  b.logs = [{ id: 'sl-a', type: 'sleep', start: Bb.msAt('2026-10-24', '20:00'), end: Bb.msAt('2026-10-25', '10:00'), note: '' }];
  const now = Bb.msAt('2026-10-26', '12:00');
  const morning = (Bb.msAt('2026-10-25', '10:00') - Bb.dayStart('2026-10-25')) / MIN;
  eq(Bb.daySummary(b, '2026-10-25', now).sleepMin, morning, '跨过零点的觉：这天只算零点以后真实睡了多久');
  eq(Bb.daySummary(b, '2026-10-24', now).sleepMin, (Bb.dayStart('2026-10-25') - Bb.msAt('2026-10-24', '20:00')) / MIN, '前一天算零点以前的');
  b.logs = [{ id: 'sl-b', type: 'sleep', start: Bb.dayStart('2026-03-28') + 12 * 3600000, end: Bb.dayStart('2026-03-30') + 3600000, note: '' }];
  eq(Bb.daySummary(b, '2026-03-29', Bb.msAt('2026-04-01', '12:00')).sleepMin, dayLen('2026-03-29'), '这一天一直在睡：就是这一天的长度（拨快的那天是 23 小时）');
});

test('生长曲线画到第几天：多画两个月，至少半年，最多两岁', () => {
  eq([0, 100, 200, 700, 900].map(Bb.growthMaxDay), [183, 183, 261, 730, 730]);
});

test('底部「宝宝」的红点：过了时间的体检和过了时间的疫苗一样算', () => {
  const b = newborn('2026-01-15');
  const allDone = (today) => BOOKB.vaccines.forEach((v) => {
    const r = Bb.vaccineRows(b, BOOKB, today).find((x) => x.id === v[0]);
    if (r.status === 'late' || r.status === 'due') Bb.setVaccine(b, v[0], { done: today });
  });
  allDone('2026-03-01');
  ok(Bb.vaccineRows(b, BOOKB, '2026-03-01').every((r) => r.status !== 'late'), '疫苗都打了');
  eq(Bb.examRows(b, BOOKB, '2026-03-01').find((r) => r.id === 'visit').status, 'late');
  eq(Bb.needsAttention(b, BOOKB, '2026-03-01'), true, '产后访视过了时间没记：有红点');
  Bb.setExam(b, 'visit', { done: '2026-01-20' });
  eq(Bb.needsAttention(b, BOOKB, '2026-03-01'), false, '记上做过了：没有红点');
  Bb.setExam(b, 'd42', { booked: '2026-03-02' });
  eq(Bb.needsAttention(b, BOOKB, '2026-03-01'), true, '明天约了体检：有红点');
});

test('月龄的边界：满 13 个月那天起才算出牙晚；2 月 29 日、月底出生的按那个月的最后一天算满月', () => {
  const b = newborn('2026-01-15');
  const late = (on) => Bb.teethSummary(Bb.teethRows(b, BOOKB, on), b, BOOKB, on).late;
  eq([late('2027-02-14'), late('2027-02-15')], [false, true], '前一天还不算，满 13 个月那天算');
  eq([Bb.addMonths('2028-01-31', 1), Bb.addMonths('2028-02-29', 12), Bb.addMonths('2028-02-29', 48)], ['2028-02-29', '2029-02-28', '2032-02-29'], '月底出生：落在那个月的最后一天');
  eq(['2029-02-27', '2029-02-28'].map((d) => Bb.ageOf('2028-02-29', d).months), [11, 12], '闰年 2 月 29 日出生：平年的 2 月 28 日满 1 岁');
  const leap = newborn('2028-02-29');
  eq(Bb.vaccineRows(leap, BOOKB, '2028-03-01').find((r) => r.id === 'mmr-1').due, '2028-10-29', '疫苗的日子也按这个算');
});

test('长牙：20 颗，按月龄标出这阵子会长的；记下第一颗时里程碑跟着记；满 13 个月还没长算晚', () => {
  const b = newborn('2026-01-15');
  let rows = Bb.teethRows(b, BOOKB, '2026-08-20');
  eq([rows.length, new Set(rows.map((r) => r.id)).size, rows.find((r) => r.id === 'ua-l').name], [20, 20, '上中切牙（左）']);
  eq(rows.filter((r) => r.status === 'now').map((r) => r.id), ['la-r', 'la-l'], '7 个月：下中切牙');
  let sum = Bb.teethSummary(rows, b, BOOKB, '2026-08-20');
  eq([sum.count, sum.first, sum.next.kind, sum.late], [0, null, '下中切牙', false]);
  eq(Bb.setTooth(b, 'la-r', '2026-08-10'), null);
  eq(b.milestones.tooth, '2026-08-10', '第一颗牙记上里程碑');
  Bb.setTooth(b, 'la-l', '2026-08-01');
  eq(b.milestones.tooth, '2026-08-01', '里程碑跟着最早的那颗');
  rows = Bb.teethRows(b, BOOKB, '2026-08-20');
  sum = Bb.teethSummary(rows, b, BOOKB, '2026-08-20');
  eq([sum.count, sum.first.id, sum.next.kind], [2, 'la-l', '上中切牙']);
  Bb.setTooth(b, 'la-l', null);
  eq(b.milestones.tooth, '2026-08-10');
  Bb.setTooth(b, 'la-r', null);
  eq(b.milestones.tooth, undefined, '都改回没长，里程碑也拿掉');
  b.milestones.tooth = '2026-07-01';
  Bb.setTooth(b, 'la-r', '2026-08-10');
  eq(b.milestones.tooth, '2026-07-01', '自己记的里程碑更早，不改');
  Bb.setTooth(b, 'la-r', null);
  eq(Bb.teethSummary(Bb.teethRows(b, BOOKB, '2027-02-20'), b, BOOKB, '2027-02-20').late, false, '记过长牙的里程碑就不算晚');
  delete b.milestones.tooth;
  eq(Bb.teethSummary(Bb.teethRows(b, BOOKB, '2027-02-20'), b, BOOKB, '2027-02-20').late, true, '满 13 个月还一颗没长');
  eq(Bb.normalize({ ...newborn(), teeth: { 'la-r': '2026-09-01', 'xx-r': '2026-09-01', 'ua-l': 'soon' } }).teeth, { 'la-r': '2026-09-01' });
});

test('哄睡声音：四种都在 -1～1、最响 0.9，同一个种子一样；嘘嘘声一阵一阵；棕色最低沉；WAV 文件头', () => {
  const Nz = globalThis.Baby.noise;
  eq(Nz.KINDS.map((k) => k.id), ['white', 'pink', 'brown', 'shush']);
  for (const k of Nz.KINDS) {
    const s = Nz.samples(k.id, { seconds: 2 });
    let peak = 0;
    for (const v of s) peak = Math.max(peak, Math.abs(v));
    ok(s.length === Nz.RATE * 2 && Math.abs(peak - 0.9) < 1e-6 && s.every((v) => v >= -1 && v <= 1), `${k.id} 的范围`);
  }
  eq(Array.from(Nz.samples('white', { seconds: 0.01 })), Array.from(Nz.samples('white', { seconds: 0.01 })), '同一个种子一样');
  ok(Nz.samples('white', { seconds: 0.01, seed: 1 })[5] !== Nz.samples('white', { seconds: 0.01, seed: 2 })[5], '换个种子不一样');
  const sh = Nz.samples('shush', { seconds: 2 });
  const R = Nz.RATE;
  const rms = (a, b) => { let t = 0; for (let i = a; i < b; i += 1) t += sh[i] ** 2; return Math.sqrt(t / (b - a)); };
  ok(rms(Math.round(0.5 * R), Math.round(0.9 * R)) > 4 * rms(Math.round(1.5 * R), Math.round(1.9 * R)), '「嘘」的时候响，中间轻');
  const rough = (s) => { let t = 0; for (let i = 1; i < s.length; i += 1) t += Math.abs(s[i] - s[i - 1]); return t / s.length; };
  const [white, pink, brown] = ['white', 'pink', 'brown'].map((k) => rough(Nz.samples(k, { seconds: 1 })));
  ok(brown < pink && pink < white, `棕色比粉红低沉、粉红比白噪音柔和 ${brown} ${pink} ${white}`);
  const w = Nz.wav(new Float32Array([0, 0.5, -1, 2]), 22050);
  const tag = (a, b) => String.fromCharCode(...w.slice(a, b));
  const dv = new DataView(w.buffer);
  eq([tag(0, 4), tag(8, 12), tag(36, 40), dv.getUint32(24, true), dv.getUint32(40, true), dv.getInt16(46, true), dv.getInt16(48, true), dv.getInt16(50, true), w.length],
    ['RIFF', 'WAVE', 'data', 22050, 8, 16384, -32767, 32767, 52]);
});

test('存奶的边界：冷冻剩 14 天算快到期；冻了快 3 个月才解冻的，按冷冻的期限算；删掉留下标记', () => {
  const b = newborn('2026-09-01');
  const DAY = 86400000;
  const at = tAt('2026-10-12', '08:00');
  const bag = Bb.addStash(b, { ml: 80, at, place: 'freezer' });
  const row = (now) => Bb.stashRows(b, now)[0];
  eq([row(at + 76 * DAY - 1).status, row(at + 76 * DAY).status], ['ok', 'soon'], '冷冻 3 个月，剩 14 天时算快到期');
  Bb.thawStash(b, bag.id, at + 89.5 * DAY);
  const r = row(at + 89.5 * DAY);
  eq([r.kind, r.until, r.status], ['thawed', at + 90 * DAY, 'ok'], '冻了 89.5 天才解冻：到冷冻的 90 天就算过期，不是再给 24 小时');
  eq([row(at + 90 * DAY - 6 * 3600000).status, row(at + 90 * DAY).status], ['soon', 'expired'], '解冻的剩 6 小时算快到期，到点过期');
  const removed = Bb.removeStash(b, bag.id);
  eq([removed.index, b.stash.length, Object.keys(b.removed).includes(`stash:${bag.id}`)], [0, 0, true], '删掉了，记下删过的标记，别的手机同步时不会带回来');
  eq(Bb.removeStash(b, bag.id), null, '已经没有了：不报错');
});

test('吸奶和存奶：冷藏 2 天、冷冻 3 个月、解冻后 24 小时；快到期和过期；用掉记成一次母乳瓶喂', () => {
  const b = newborn('2026-09-01');
  const at = tAt('2026-10-12', '08:00');
  const f = (left, right) => ({ date: '2026-10-12', time: '08:00', left, right, note: '' });
  eq(Bb.readLog('pump', f('60', ''), at + 60000), { type: 'pump', start: at, note: '', left: 60, right: 0 });
  ok(Bb.readLog('pump', f('', ''), at).error && Bb.readLog('pump', f('600', '10'), at).error, '没填或者太多');
  Bb.addLog(b, Bb.readLog('pump', f('60', '50'), at));
  const day = Bb.daySummary(b, '2026-10-12', at + 3600000);
  eq([day.pumps, day.pumpMl, day.feeds], [1, 110, 0], '吸奶不算喂奶');
  eq(Bb.addStash(b, { ml: 3, at, place: 'fridge' }), null);
  eq(Bb.addStash(b, { ml: 100, at, place: 'counter' }), null);
  const fridge = Bb.addStash(b, { ml: '120', at, place: 'fridge' });
  const freezer = Bb.addStash(b, { ml: 90, at: at - 86400000, place: 'freezer' });
  let rows = Bb.stashRows(b, at + 3600000);
  eq(rows.map((r) => [r.ml, r.kind, r.status]), [[90, 'freezer', 'ok'], [120, 'fridge', 'ok']], '先存的在前');
  eq([rows[1].until, rows[0].until], [at + 2 * 86400000, at - 86400000 + 90 * 86400000]);
  eq(Bb.stashRows(b, at + 40 * 3600000)[1].status, 'soon', '冷藏的还剩 8 小时');
  eq(Bb.stashRows(b, at + 49 * 3600000)[1].status, 'expired', '冷藏超过 2 天');
  eq(Bb.thawStash(b, fridge.id, at), null, '冷藏的不用解冻');
  Bb.thawStash(b, freezer.id, at + 2 * 3600000);
  rows = Bb.stashRows(b, at + 22 * 3600000);
  eq([rows[0].kind, rows[0].until, rows[0].status], ['thawed', at + 26 * 3600000, 'soon'], '解冻后 24 小时内用完');
  eq(Bb.stashRows(b, at + 27 * 3600000)[0].status, 'expired');
  const used = Bb.useStash(b, fridge.id, at + 5 * 3600000);
  eq([used.bag.ml, used.log.type, used.log.milk, used.log.ml, b.stash.length], [120, 'bottle', 'breast', 120, 1]);
  Bb.removeLog(b, used.log.id);
  Bb.restoreStash(b, used);
  eq(b.stash.map((x) => x.ml), [90, 120], '撤销放回原处');
  const big = Bb.addStash(b, { ml: 450, at, place: 'fridge' });
  eq(Bb.useStash(b, big.id, at + 3600000).log.ml, 450, '一大袋用掉，记的就是这么多');
  eq(Bb.normalize(JSON.parse(JSON.stringify(b))).logs.filter((l) => l.ml === 450).length, 1, '重新打开也还在');
  const raw = { ...newborn(), stash: [{ id: 'mk-1', ml: '100', at, place: 'fridge', thawedAt: at }, { id: 'mk-2', ml: 1000, at, place: 'freezer' }, { id: 'BAD', ml: 50, at, place: 'fridge' }],
    logs: [{ id: 'pu-1', type: 'pump', start: at, left: '70', right: 0 }, { id: 'pu-2', type: 'pump', start: at, left: 0, right: 0 }] };
  const n = Bb.normalize(raw);
  eq([n.stash, n.logs.map((l) => [l.id, l.left, l.right])], [[{ id: 'mk-1', ml: 100, at, place: 'fridge', thawedAt: null }], [['pu-1', 70, 0]]]);
  const old = newborn();
  delete old.stash;
  eq(Bb.normalize(old).stash, []);
});

test('最近 7 天：每天的小结，出生前的不算；睡多久的参考按月龄；柱状图带推荐范围', () => {
  eq([0, 3, 4, 11, 12, 35, 36, 71, 72].map(Bb.sleepNeed), [[14, 17], [14, 17], [12, 16], [12, 16], [11, 14], [11, 14], [10, 13], [10, 13], null]);
  const b = newborn('2026-10-08');
  Bb.addLog(b, { type: 'sleep', start: tAt('2026-10-10', '22:00'), end: tAt('2026-10-11', '06:00'), note: '' });
  Bb.addLog(b, { type: 'bottle', start: tAt('2026-10-12', '09:00'), ml: 90, milk: 'formula', note: '' });
  Bb.addLog(b, { type: 'diaper', start: tAt('2026-10-12', '09:30'), pee: true, poo: false, color: '', note: '' });
  const week = Bb.weekSummary(b, '2026-10-12', tAt('2026-10-12', '12:00'));
  eq(week.map((d) => [d.date, d.has, d.sleepMin, d.feeds, d.diapers]), [
    ['2026-10-08', false, 0, 0, 0], ['2026-10-09', false, 0, 0, 0], ['2026-10-10', true, 120, 0, 0], ['2026-10-11', true, 360, 0, 0], ['2026-10-12', true, 0, 1, 1],
  ]);
  const svg = Chart.bars({ bars: [{ label: '周一', value: 13.5, text: '13.5' }, { label: '今天', value: 0, text: '0', today: true }], band: [14, 17], width: 320, height: 190, label: '睡眠' });
  ok(svg.includes('class="c-need"') && (svg.match(/<rect[^>]*class="c-bar/g) || []).length === 1 && svg.includes('13.5') && !svg.includes('NaN'), '一根柱子、一条推荐范围');
});

test('辅食反应：标爱吃、不爱吃、有反应；有反应的食材，含它的辅食不再推荐', () => {
  const b = newborn('2026-03-02');
  ['强化铁米粉', '猪肉', '南瓜', '胡萝卜', '鸡蛋'].forEach((f) => { b.tried[f] = '2026-09-10'; });
  const today = '2026-10-12';
  const hasEgg = (list) => list.some((r) => r.items.some((i) => i[0] === '鸡蛋'));
  const days = Array.from({ length: 20 }, (_, i) => D.addDays(today, i));
  ok(days.some((d) => hasEgg(Bb.foodToday(FOOD, BOOKB, b, d))), '没标之前会推荐带鸡蛋的');
  Bb.setFoodNote(b, '鸡蛋', 'reaction', '嘴边起了小红点', today);
  ok(days.every((d) => !hasEgg(Bb.foodToday(FOOD, BOOKB, b, d))), '有反应的鸡蛋不再推荐');
  eq([Bb.reactionsIn(b, FOOD.recipes.find((r) => r.id === 'egg-custard')), Bb.reactionsIn(b, FOOD.recipes.find((r) => r.id === 'pumpkin-puree'))], [['鸡蛋'], []]);
  eq(b.foodNotes['鸡蛋'], { feel: 'reaction', note: '嘴边起了小红点', date: today });
  Bb.setFoodNote(b, '南瓜', 'like', '', today);
  eq(b.foodNotes['南瓜'].feel, 'like');
  Bb.setFoodNote(b, '南瓜', '', '', today);
  eq(b.foodNotes['南瓜'], undefined, '不标了就删掉');
  const raw = { ...newborn(), foodNotes: { 鸡蛋: { feel: 'reaction', note: 'x'.repeat(50), date: 'bad' }, 南瓜: { feel: 'meh' }, '': { feel: 'like' } } };
  eq(Bb.normalize(raw).foodNotes, { 鸡蛋: { feel: 'reaction', note: 'x'.repeat(40), date: null } });
  const old = newborn();
  delete old.foodNotes;
  eq(Bb.normalize(old).foodNotes, {});
});

test('下次喂奶：最近 24 小时里间隔的中位数，夜里睡长觉的不算；记得太少、正在亲喂、隔太久了都不估', () => {
  const b = newborn('2026-10-01');
  const bottle = (day, hm) => Bb.addLog(b, { type: 'bottle', start: tAt(day, hm), ml: 90, milk: 'formula', note: '' });
  bottle('2026-10-12', '05:40');
  bottle('2026-10-12', '09:00');
  eq(Bb.nextFeed(b, tAt('2026-10-12', '10:00')), null, '只有一个间隔');
  Bb.addLog(b, { type: 'breast', start: tAt('2026-10-12', '12:30'), end: tAt('2026-10-12', '12:45'), left: 450, right: 450, side: null, since: null, note: '' });
  eq(Bb.nextFeed(b, tAt('2026-10-12', '13:00')), { at: tAt('2026-10-12', '15:55'), gap: 205, due: false });
  eq(Bb.nextFeed(b, tAt('2026-10-12', '16:10')).due, true);
  bottle('2026-10-12', '22:00');
  eq(Bb.nextFeed(b, tAt('2026-10-12', '22:30')).at, tAt('2026-10-13', '01:25'), '9 个半小时的那次不算');
  eq(Bb.nextFeed(b, tAt('2026-10-13', '07:30')), null, '8 小时以上没记，估不准');
  Bb.addLog(b, { type: 'food', start: tAt('2026-10-12', '22:10'), text: '米粉', amount: '', recipe: '', note: '' });
  eq(Bb.nextFeed(b, tAt('2026-10-12', '22:30')).at, tAt('2026-10-13', '01:25'), '辅食不算喂奶');
  Bb.startBreast(b, 'left', tAt('2026-10-12', '23:00'));
  eq(Bb.nextFeed(b, tAt('2026-10-12', '23:05')), null, '正在喂');
});

test('出生后要办的事：按上海的顺序，前面没办的先等着；少儿住院互助基金 2 个月内，育儿补贴第二年年底前', () => {
  const ids = BOOKB.papers.map((p) => p.id);
  eq(ids, ['cert', 'hukou', 'insure', 'fund', 'card', 'vax', 'subsidy', 'maternity']);
  ok(BOOKB.papers.every((p) => p.name && p.how && (p.after || []).every((a) => ids.indexOf(a) >= 0 && ids.indexOf(a) < ids.indexOf(p.id))), '要先办的排在前面');
  const b = newborn('2026-10-10');
  let rows = Bb.paperRows(b, BOOKB, '2026-10-12');
  const row = (id) => rows.find((r) => r.id === id);
  eq([row('cert').status, row('hukou').status, row('hukou').wait, row('fund').by, row('subsidy').by, row('vax').status], ['todo', 'waiting', ['cert'], '2026-12-10', '2027-12-31', 'todo']);
  eq(Bb.nextPaper(rows).id, 'cert');
  eq(Bb.togglePaper(b, 'cert', '2026-10-12'), null);
  Bb.togglePaper(b, 'hukou', '2026-10-13');
  rows = Bb.paperRows(b, BOOKB, '2026-11-30');
  eq([row('cert').status, row('hukou').done, row('insure').status, row('fund').status, Bb.nextPaper(rows).id], ['done', '2026-10-13', 'todo', 'soon', 'insure']);
  rows = Bb.paperRows(b, BOOKB, '2026-12-11');
  eq(row('fund').status, 'late');
  eq(Bb.togglePaper(b, 'cert', '2026-12-11'), '2026-10-12', '取消勾选，返回原来的日子');
  eq(b.papers.cert, undefined);
  eq(Bb.normalize({ ...newborn(), papers: { cert: '2026-10-12', 'BAD ID': '2026-10-12', hukou: 'soon' } }).papers, { cert: '2026-10-12' });
  const old = newborn();
  delete old.papers;
  eq(Bb.normalize(old).papers, {}, '老数据没有这一项');
});

test('里程碑：这阵子会的、还早的、一般已经会了的；记下的带上那时几个月大；自己加的', () => {
  const b = newborn('2026-01-15');
  let rows = Bb.milestoneRows(b, BOOKB, '2026-06-20');
  const st = (id) => rows.find((r) => r.id === id).status;
  eq([st('smile'), st('roll'), st('walk')], ['past', 'now', 'soon']);
  b.milestones.roll = '2026-06-01';
  rows = Bb.milestoneRows(b, BOOKB, '2026-06-20');
  eq([st('roll'), rows.find((r) => r.id === 'roll').at.months], ['done', 4]);
  const m = Bb.addMoment(b, '第一次去公园', '2026-05-01');
  eq([b.moments.length, m.name], [1, '第一次去公园']);
  ok(BOOKB.milestones.every(([id, name, from, to]) => id && name && from < to), '里程碑的月份');
});

test('体温：按部位分正常、低热、中等、高热，偏低单独提醒', () => {
  eq([36.8, 37.6, 38.5, 39.2, 35.5].map((v) => Bb.tempLevel(BOOKB, v, 'armpit')), ['normal', 'low', 'mid', 'high', 'cool']);
  eq([37.9, 38.2, 39.1].map((v) => Bb.tempLevel(BOOKB, v, 'ear')), ['normal', 'low', 'mid']);
  eq([36.3, 36.5].map((v) => Bb.tempLevel(BOOKB, v, 'armpit', 10)), ['cool', 'normal'], '新生儿腋下低于 36.5℃ 就算偏低（WHO）');
  eq([36.3, 35.9].map((v) => Bb.tempLevel(BOOKB, v, 'armpit', 60)), ['normal', 'cool'], '满月以后还是低于 36℃ 才算');
  const kid = { birthDate: '2026-10-01' };
  eq([Bb.tempOf(BOOKB, kid, { value: 36.3, site: 'armpit', start: tAt('2026-10-20', '08:00') }), Bb.tempOf(BOOKB, kid, { value: 36.3, site: 'armpit', start: tAt('2026-11-15', '08:00') })],
    ['cool', 'normal'], '按量的那天宝宝多大算');
  eq([Bb.isFever('low'), Bb.isFever('normal'), Bb.isFever('cool')], [true, false, false]);
});

test('体温分级的边界：腋下 37.5 起低热，38.1 起中等，39.1 起高热；额温同腋下；新生儿到第 28 天前', () => {
  const lv = (site, days) => (v) => Bb.tempLevel(BOOKB, v, site, days);
  eq([37.4, 37.5, 38.0, 38.1, 39.0, 39.1].map(lv('armpit')), ['normal', 'low', 'low', 'mid', 'mid', 'high'], '腋下');
  eq([37.9, 38.0, 38.5, 38.6, 39.5, 39.6].map(lv('ear')), ['normal', 'low', 'low', 'mid', 'mid', 'high'], '耳温整体高 0.5℃');
  eq([37.4, 37.5, 38.1, 39.1].map(lv('forehead')), [37.4, 37.5, 38.1, 39.1].map(lv('armpit')), '额温和腋下一样');
  eq([37.5, 39.1].map(lv('nose')), ['low', 'high'], '不认识的部位按腋下算');
  eq([36.0, 35.9].map(lv('armpit')), ['normal', 'cool'], '不知道多大时：低于 36℃ 才算偏低');
  eq([36.4, 36.5].map(lv('armpit', 27)), ['cool', 'normal'], '第 27 天还是新生儿：低于 36.5℃ 偏低');
  eq([36.4, 35.9].map(lv('armpit', 28)), ['normal', 'cool'], '第 28 天起按大宝宝算');
  eq(BOOKB.newbornDays, 28);
});

test('辅食：按月龄分阶段；推荐一次只加一样新食材，刚加过的 3 天里不加，刚开始先补铁', () => {
  eq([5, 6, 8, 11, 15, 30].map((m) => (Bb.foodStage(BOOKB, m) || {}).name || null), [null, '6 个月', '7～9 个月', '10～12 个月', '1～2 岁', '1～2 岁']);
  const b = newborn('2026-04-01');
  let today = Bb.foodToday(FOOD, BOOKB, b, '2026-10-05');
  eq([today.length, Bb.newFoods(FOOD, b, today[0]).length, today[0].good.includes('iron')], [1, 1, true]);
  Bb.markTried(FOOD, b, FOOD.recipes.find((r) => r.id === 'iron-cereal'), '2026-10-01');
  Bb.markTried(FOOD, b, FOOD.recipes.find((r) => r.id === 'pork-puree'), '2026-10-04');
  eq(b.tried, { 强化铁米粉: '2026-10-01', 猪肉: '2026-10-04' });
  today = Bb.foodToday(FOOD, BOOKB, b, '2026-10-05');
  ok(today.length === 2 && today.every((r) => Bb.newFoods(FOOD, b, r).length === 0), '刚加过猪肉，今天不加新的');
  today = Bb.foodToday(FOOD, BOOKB, b, '2026-10-08');
  eq(today.filter((r) => Bb.newFoods(FOOD, b, r).length === 1).length, 1);
  eq(Bb.toggleTried(b, '南瓜', '2026-10-08'), true);
  eq(Bb.toggleTried(b, '南瓜', '2026-10-08'), false);
  const older = newborn('2025-10-01');
  ok(Bb.foodToday(FOOD, BOOKB, older, '2026-10-12').length <= 3, '一岁多也有推荐');
  ok(Bb.foodList(FOOD).indexOf('强化铁米粉') < Bb.foodList(FOOD).indexOf('虾仁'), '食材按阶段排');
});

test('辅食食谱：编号唯一，阶段、营养、易过敏的都登记过；1 岁以内不放盐糖蜂蜜，不给整粒坚果', () => {
  const tags = FOOD.tags.map((t) => t[0]);
  const allergens = FOOD.allergens.map((a) => a[0]);
  const seen = new Set();
  for (const r of FOOD.recipes) {
    ok(/^[a-z0-9-]{2,30}$/.test(r.id) && !seen.has(r.id), `编号 ${r.id}`);
    seen.add(r.id);
    ok([6, 7, 10, 13].includes(r.stage) && r.name && r.minutes > 0 && r.steps.length && r.items.length, `${r.id} 缺内容`);
    ok(r.good.every((g) => tags.includes(g)) && r.allergens.every((a) => allergens.includes(a)), `${r.id} 的标签`);
    const words = [...r.items.flat(), ...r.steps].join('');
    ok(!/蜂蜜|整粒|整颗/.test(words), `${r.name} 有蜂蜜或整粒的东西`);
    if (r.stage < 13) ok(!/盐|糖|酱油/.test(r.items.map((i) => i[0]).join('')) && !/加盐|放盐|加糖/.test(r.steps.join('')), `${r.name} 1 岁以内放了盐糖`);
    if (r.items.some(([n]) => /鸡蛋/.test(n))) ok(r.allergens.includes('egg'), `${r.name} 有鸡蛋没标`);
    if (r.items.some(([n]) => /鱼/.test(n))) ok(r.allergens.includes('fish'), `${r.name} 有鱼没标`);
    if (r.items.some(([n]) => /虾/.test(n))) ok(r.allergens.includes('shrimp'), `${r.name} 有虾没标`);
    if (r.items.some(([n]) => /面|皮/.test(n) && n !== '豆腐')) ok(r.allergens.includes('wheat'), `${r.name} 有小麦没标`);
  }
  for (const stage of [6, 7, 10, 13]) ok(FOOD.recipes.filter((r) => r.stage === stage).length >= 5, `${stage} 个月的太少`);
  ok(FOOD.recipes.filter((r) => r.stage === 6 && r.good.includes('iron')).length >= 3, '6 个月要有好几样补铁的');
});

test('辅食食材的名字就是编号：吃过的、标记都按名字存，名字不能随手改', () => {
  const NAMES = ['强化铁米粉', '猪肉', '牛肉', '猪肝', '南瓜', '胡萝卜', '西兰花', '土豆', '苹果', '香蕉', '鸡蛋', '大米', '鲈鱼', '菠菜', '小米', '鸡肉',
    '豆腐', '小油菜', '面条', '番茄', '红薯', '燕麦片', '面粉', '西葫芦', '三文鱼', '虾仁', '馄饨皮', '洋葱', '饺子皮', '白菜', '香菇'];
  const used = new Set(FOOD.recipes.flatMap((r) => r.items.map((i) => i[0])).filter((n) => !FOOD.plain.includes(n)));
  const gone = NAMES.filter((n) => !used.has(n));
  ok(!gone.length, `这些食材名不见了：${gone.join('、')}。宝宝的 tried、foodNotes 用名字当键，改名要在读记录时把旧名字换成新的；换语言只换显示的名字`);
  const added = [...used].filter((n) => !NAMES.includes(n));
  ok(!added.length, `新加的食材，名字加进上面的名单：${added.join('、')}`);
});

test('辅食菜名前的小圆点：和孕期食谱同名的食材同一个颜色，除了水奶油淀粉每样都有颜色；粥、软饭、面条取肉和菜', () => {
  const hex = /^#[0-9A-F]{6}$/;
  const colors = { ...BOOK.colors, ...FOOD.colors };
  const used = new Set(FOOD.recipes.flatMap((r) => r.items.map((i) => i[0])));
  Object.entries(FOOD.colors).forEach(([name, c]) => ok(hex.test(c) && !BOOK.colors[name] && used.has(name), `${name} 的颜色 ${c}`));
  FOOD.plain.forEach((name) => ok(!colors[name], `${name} 不该有颜色`));
  for (const r of FOOD.recipes) {
    r.items.forEach(([name]) => ok(FOOD.plain.includes(name) || colors[name], `${r.id} 的「${name}」没有颜色`));
    if (r.dot) ok(r.dot.length === 2 && r.dot.every((n) => colors[n] && r.items.some((i) => i[0] === n)), `${r.id} 的 dot`);
    if (r.items.some(([n]) => n === '大米' || n === '面条')) ok(r.dot && !r.dot.includes('大米') && !r.dot.includes('面条'), `${r.id} 的小圆点该取肉和菜`);
    const [a, b] = R.dotOf(colors, r);
    ok(hex.test(a) && hex.test(b), `${r.id} 的小圆点 ${a} ${b}`);
  }
  const dot = (id) => R.dotOf(colors, FOOD.recipes.find((r) => r.id === id));
  eq(dot('potato-puree'), [colors['土豆'], colors['土豆']]);
  eq(dot('beef-carrot-congee'), [colors['牛肉'], colors['胡萝卜']]);
  eq(dot('chicken-balls'), [colors['鸡肉'], colors['胡萝卜']]);
  eq(dot('egg-tomato-noodle'), R.dotOf(BOOK.colors, R.find(BOOK, 'tomato-egg-noodle')));
});

// ---------- chart ----------

test('体重曲线：空数据不画，有数据时点数正确且没有 NaN', () => {
  eq(Chart.weight({ weights: [], dueDate: DUE, preWeight: null, today: '2026-10-12', width: 500, height: 200 }), '');
  const weights = [{ date: '2026-08-01', kg: 53.1 }, { date: '2026-09-01', kg: 54.6 }, { date: '2026-10-12', kg: 56.2 }];
  const svg = Chart.weight({ weights, dueDate: DUE, preWeight: 52, today: '2026-10-12', width: 500, height: 200 });
  eq((svg.match(/<circle/g) || []).length, 3);
  ok(!svg.includes('NaN') && !svg.includes('Infinity'), '坐标里有 NaN');
  ok(svg.includes('孕前 52.0') && svg.includes('今天'));
  const single = Chart.weight({ weights: weights.slice(0, 1), dueDate: DUE, preWeight: null, today: '2026-10-12', width: 300, height: 180 });
  ok(single.includes('<circle') && !single.includes('NaN'));
  ok(!svg.includes('c-gain'), '没给 plan 不画推荐范围');
  const plan = M.gainPlan({ preWeight: 52, height: 160 });
  const banded = Chart.weight({ weights, dueDate: DUE, preWeight: 52, plan, today: '2026-10-12', width: 500, height: 200 });
  ok(banded.includes('class="c-gain"') && !banded.includes('NaN') && banded.includes('浅绿色是推荐范围'), '画出推荐范围');
  ok(!Chart.weight({ weights, dueDate: DUE, preWeight: 52, plan: { applies: false }, today: '2026-10-12', width: 500, height: 200 }).includes('c-gain'));
});

test('生长曲线：五条百分位线和两层底色，宝宝的点连成线，没有 NaN', () => {
  const svg = Chart.growth({
    curves: Bb.curves(STD, 'weight', 'girl', 200),
    points: [{ day: 0, value: 3.2, date: '2026-08-15' }, { day: 31, value: 4.4, date: '2026-09-15' }, { day: 58, value: 5.3, date: '2026-10-12' }],
    unit: 'kg', label: '体重曲线', width: 360, height: 240,
  });
  eq([(svg.match(/class="c-pline/g) || []).length, (svg.match(/class="c-band/g) || []).length, (svg.match(/<circle/g) || []).length], [5, 2, 3]);
  ok(svg.includes('P97') && svg.includes('0月') && !svg.includes('NaN') && svg.includes('aria-label="体重曲线"'), '标签和数');
});

// ---------- 离线缓存 ----------

test('离线缓存清单里有页面用到的每个文件，清单里的文件也都在', () => {
  const files = readFile('sw.js').match(/const FILES = \[([^\]]*)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const assets = [...PAGE.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  const icons = JSON.parse(readFile('manifest.webmanifest')).icons.map((i) => i.src);
  eq([...assets, ...icons].filter((f) => !files.includes(f)), [], '清单里缺了');
  eq(files.filter((f) => !['./', 'index.html', ...assets, ...icons].includes(f)), [], '页面已经不用了，清单里还留着');
  eq(files.filter((f, i) => files.indexOf(f) !== i), [], '清单里重复了');
  eq(files.filter((f) => f !== './' && !readFile(f, 'binary').length), [], '这些文件是空的');
});

// ---------- 两台手机合并 ----------

const Mg = globalThis.Baby.merge;
const clone = (x) => JSON.parse(JSON.stringify(x));
// 另一台手机：同一份记录存成文字再读回来、校验一遍，跟真的存过、传过去一样
const viaFile = (s) => M.normalize(clone(s));
const statOf = (r, tag) => r.stats.find((s) => s.tag === tag) || { added: 0, updated: 0, dropped: 0, kept: 0 };
const stat = (tag, added, updated, dropped, kept, unit = 'entry') => ({ tag, unit, added, updated, dropped, kept });

/** 每样记录都有的一台：孕期的、宝宝的，都是刚记下、还没存过的样子 */
function fullState() {
  const s = M.createState({ dueDate: DUE, preWeight: 52 });
  M.upsertWeight(s, '2026-10-10', 56.2);
  M.addBp(s, { date: '2026-10-12', time: '08:30', sys: '118', dia: '76', pulse: '', note: '' });
  M.setGlucose(s, { date: '2026-10-12', slot: 'fasting', value: '5.1' });
  M.addMed(s, { name: '叶酸', kind: 'supplement', dose: '', start: '2026-02-01', end: '', note: '' });
  M.addUltrasound(s, { date: '2026-09-25', values: { bpd: '48' }, placenta: '', note: '' });
  J.add(s, { mood: 'calm', text: '今天很好', date: '2026-10-12' }, '2026-10-12', Date.UTC(2026, 9, 12, 4));
  M.startKicks(s, Date.UTC(2026, 9, 12, 2));
  M.tapKick(s, Date.UTC(2026, 9, 12, 2, 1));
  M.toggleContraction(s, Date.UTC(2026, 9, 12, 3));
  M.addCheckup(s, { title: '复查', date: '2026-11-01', items: ['血常规'] });
  M.addBagItem(s, 'baby', '口水巾');
  s.baby = newborn();
  const b = s.baby;
  Bb.addLog(b, Bb.readLog('diaper', { date: '2026-10-12', time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
  Bb.setGrowth(b, { date: '2026-09-15', weight: '4.4', length: '55' });
  Bb.addMoment(b, '第一次去公园', '2026-10-01');
  Bb.addExtraVaccine(b, { name: '13 价肺炎', date: '2026-10-05', done: true });
  Bb.addStash(b, { ml: 100, at: tAt('2026-10-12', '07:00'), place: 'fridge' });
  return s;
}

test('合并：指纹不管字段顺序和空着的字段；存一遍再读出来，每条的指纹都不变', () => {
  eq(Mg.sign({ a: 1, b: null, c: '', d: [] }), Mg.sign({ a: 1 }));
  eq(Mg.sign({ b: 2, a: 1 }), Mg.sign({ a: 1, b: 2 }));
  ok(Mg.sign({ a: 1 }) !== Mg.sign({ a: 2 }) && Mg.sign({ done: true }) !== Mg.sign({}), '内容不一样指纹就不一样');
  const s = fullState();
  const back = viaFile(s);
  const kinds = [['weights', (w) => w.date], ['bp'], ['glucose', (g) => g.date + g.slot], ['meds'], ['ultrasounds'], ['journal'],
    ['kicks'], ['contractions'], ['checkups'], ['bag']];
  const check = (a, b, field, key = (x) => x.id) => {
    ok(a[field].length > 0, `${field} 没有记录`);
    for (const x of a[field]) eq(Mg.sign(b[field].find((y) => key(y) === key(x))), Mg.sign(x), field);
  };
  kinds.forEach(([field, key]) => check(s, back, field, key));
  [['logs'], ['growth', (g) => g.date], ['moments'], ['extraVaccines'], ['stash']].forEach(([field, key]) => check(s.baby, back.baby, field, key));
});

test('合并：两边各记各的合在一起，分不出先后的同一条以这台为准，空着的补上', () => {
  const base = M.createState({ dueDate: DUE });
  M.upsertWeight(base, '2026-10-01', 55);
  const mine = viaFile(base);
  const other = viaFile(base);
  M.upsertWeight(mine, '2026-10-10', 56);
  M.upsertWeight(other, '2026-10-10', 56.4);
  M.upsertWeight(other, '2026-10-11', 56.3);
  J.add(mine, { mood: 'calm', text: '我记的', date: '2026-10-12' }, '2026-10-12', Date.UTC(2026, 9, 12, 1));
  J.add(other, { mood: 'happy', text: '爸爸记的', date: '2026-10-12' }, '2026-10-12', Date.UTC(2026, 9, 12, 2));
  M.addCheckup(other, { title: '牙科检查', date: '2026-11-03', items: [] });
  other.checkups.find((c) => c.id === 'nt').done = true;
  other.checkups.find((c) => c.id === 'anomaly').date = '2026-10-20';
  other.bag.find((x) => x.id === 'diapers').done = true;
  other.profile.height = 160;
  const before = clone(mine);
  const r = Mg.merge(mine, other);
  eq(mine, before, '不改这台原来的');
  const s = r.state;
  eq(s.weights.map((w) => [w.date, w.kg]), [['2026-10-01', 55], ['2026-10-10', 56], ['2026-10-11', 56.3]]);
  eq(statOf(r, 'weight'), stat('weight', 1, 0, 0, 1));
  eq(s.journal.map((e) => e.text).sort(), ['我记的', '爸爸记的'].sort());
  ok(s.checkups.some((c) => c.title === '牙科检查'), '对方加的产检');
  ok(s.checkups.find((c) => c.id === 'nt').done && s.checkups.find((c) => c.id === 'anomaly').date === '2026-10-20', '对方填的日期、勾的做完补上');
  ok(s.bag.find((x) => x.id === 'diapers').done, '待产包对方勾了的补上');
  eq(s.profile.height, 160, '这台没填的身高用对方的');
  eq([r.notes, r.added, r.dropped], [[], 3, 0], '体重、心情、产检各加 1 条');
  const again = Mg.merge(s, other);
  eq([again.added, again.dropped], [0, 0], '再合一次没有新的');
  other.profile.dueDate = '2027-02-01';
  ok(/预产期不一样/.test(Mg.merge(mine, other).notes.map(zh).join()), '预产期不一样要说');
});

test('合并：对方删掉的这台也删；这台删过的不会加回来；撤销删除、删之前改过的都不删', () => {
  const base = M.createState({ dueDate: DUE });
  const e1 = J.add(base, { mood: 'calm', text: '一', date: '2026-10-10' }, '2026-10-12', Date.UTC(2026, 9, 10, 1));
  const e2 = J.add(base, { mood: 'calm', text: '二', date: '2026-10-11' }, '2026-10-12', Date.UTC(2026, 9, 11, 1));
  const bp = M.addBp(base, { date: '2026-10-12', time: '08:30', sys: '118', dia: '76', pulse: '', note: '' });
  M.upsertWeight(base, '2026-10-10', 56.2);
  const mine = viaFile(base);
  const other = viaFile(base);
  J.remove(other, e1.id);
  J.remove(other, e2.id);
  mine.journal.find((e) => e.id === e2.id).text = '二，后来补了几句';
  M.removeBp(mine, bp.id);
  M.upsertWeight(mine, '2026-10-10', 56.2);
  const w = M.removeWeight(mine, '2026-10-10');
  mine.weights.push(w);
  const r = Mg.merge(mine, viaFile(other));
  eq(r.state.journal.map((e) => e.id), [e2.id], '一模一样的那条跟着删，改过的留着');
  eq(statOf(r, 'journal').dropped, 1);
  eq(r.state.bp, [], '这台删过的血压不会被加回来');
  eq(r.state.weights.length, 1, '这台删了又撤销的还在');
  ok(r.state.removed[`journal:${e1.id}`] && r.state.removed[`bp:${bp.id}`], '两边的标记都留着');
  const back = Mg.merge(viaFile(other), viaFile(mine));
  eq(back.state.weights.length, 1, '对方那台：这台撤销了删除，就不跟着删');
  eq(back.state.bp, [], '对方那台：这台删掉的血压也删了');
  eq(back.state.journal.map((e) => e.id), [e2.id], '对方那台：自己删过的不加回来，这台后来改过的那条宁可留着');
});

test('合并：内置的产检、待产包，删过的标记按只留编号的样子签的也认', () => {
  const base = M.createState({ dueDate: DUE });
  const removeSlim = (s, field, tag, id, slim) => {
    const [x] = s[field].splice(s[field].findIndex((y) => y.id === id), 1);
    Mg.drop(s.removed, `${tag}:${id}`, slim(x));
  };
  const has = (s, field, id) => s[field].some((x) => x.id === id);
  const mine = viaFile(base);
  const other = viaFile(base);
  removeSlim(other, 'checkups', 'checkup', 'nt', C.slimCheckup);
  removeSlim(other, 'bag', 'bag', 'diapers', C.slimBagItem);
  const r = Mg.merge(mine, viaFile(other));
  ok(!has(r.state, 'checkups', 'nt') && !has(r.state, 'bag', 'diapers'), '对方删掉的这台也删');
  const back = Mg.merge(viaFile(other), viaFile(mine));
  ok(!has(back.state, 'checkups', 'nt') && !has(back.state, 'bag', 'diapers'), '对方那台：自己删过的不加回来');
  mine.checkups.find((c) => c.id === 'anomaly').date = '2026-10-20';
  removeSlim(other, 'checkups', 'checkup', 'anomaly', C.slimCheckup);
  ok(has(Mg.merge(mine, viaFile(other)).state, 'checkups', 'anomaly'), '这台填过日期的不跟着删');
  const third = viaFile(base);
  M.removeCheckup(third, 'w28');
  ok(!has(Mg.merge(viaFile(base), viaFile(third)).state, 'checkups', 'w28'), '按带说明文字的样子签的（现在的写法）照样认');
});

test('合并：宝宝 — 这台还没有就整个拿来，同一个宝宝逐项合，出生日期不一样要说', () => {
  const preg = M.createState({ dueDate: DUE });
  const other = fullState();
  const r = Mg.merge(preg, viaFile(other));
  eq(r.state.baby, viaFile(other).baby, '整个拿过来');
  eq([statOf(r, 'birth').added, statOf(r, 'log').added], [1, 1]);

  const twin = fullState();
  twin.baby.birthDate = '2026-08-16';
  const diff = Mg.merge(fullState(), viaFile(twin));
  ok(/出生日期不一样，用的是这台手机上的/.test(diff.notes.map(zh).join()), diff.notes.map(zh).join());
  eq(diff.state.baby.birthDate, '2026-08-15');

  const base = viaFile(fullState());
  const mine = clone(base);
  const dad = clone(base);
  const at = tAt('2026-10-12', '10:00');
  Bb.addLog(mine.baby, Bb.readLog('bottle', { date: '2026-10-12', time: '10:00', ml: '90', milk: 'formula' }, at));
  Bb.addLog(dad.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '10:30', poo: true }, at + 3600e3));
  Bb.removeLog(dad.baby, base.baby.logs[0].id);
  Bb.setVaccine(dad.baby, 'hepb-2', { done: '2026-09-15' });
  Bb.setTooth(dad.baby, 'la-r', '2026-10-01');
  Bb.togglePaper(dad.baby, 'cert', '2026-08-20');
  Bb.setFoodNote(dad.baby, '鸡蛋', 'reaction', '起了小红点', '2026-10-12');
  dad.baby.tried['南瓜'] = '2026-10-10';
  Bb.setGrowth(dad.baby, { date: '2026-10-10', weight: '6.1', length: '60' });
  mine.baby.milestones.roll = '2026-09-01';
  dad.baby.milestones.roll = '2026-09-05';
  const m = Mg.merge(mine, viaFile(dad));
  const b = m.state.baby;
  eq(b.logs.map((l) => l.type).sort(), ['bottle', 'diaper'], '各记的都在，爸爸删掉的那条也删了');
  eq(statOf(m, 'log'), stat('log', 1, 0, 1, 0));
  eq([b.vaccines['hepb-2'].done, b.teeth['la-r'], b.papers.cert, b.foodNotes['鸡蛋'].feel, b.tried['南瓜']],
    ['2026-09-15', '2026-10-01', '2026-08-20', 'reaction', '2026-10-10']);
  eq(b.growth.map((g) => g.date), ['2026-08-15', '2026-09-15', '2026-10-10'], '出生那天的、各记的都在');
  eq([b.milestones.roll, b.milestones.tooth], ['2026-09-01', '2026-10-01'], '里程碑这台记过的不动，没记的加上');
  eq(statOf(m, 'milestone').kept, 1);
});

test('合并：两边都在计时的不合，对方停了的那条用停了的', () => {
  const base = viaFile(fullState());
  const mine = clone(base);
  const dad = clone(base);
  const t = tAt('2026-10-12', '13:00');
  Bb.startSleep(mine.baby, t);
  Bb.startSleep(dad.baby, t + 5 * MINUTE);
  const r = Mg.merge(mine, viaFile(dad));
  eq(r.state.baby.logs.filter((l) => l.type === 'sleep').length, 1, '只留这台在计时的');
  ok(/正在计时/.test(r.notes.map(zh).join()), r.notes.map(zh).join());
  const shared = Mg.merge(mine, viaFile(mine)).state;
  const dad2 = viaFile(shared);
  Bb.stopSleep(dad2.baby, t + 40 * MINUTE);
  const done = Mg.merge(shared, dad2).state.baby.logs.find((l) => l.type === 'sleep');
  eq(done.end, t + 40 * MINUTE, '对方已经停了，就用停了的');
});

test('合并：盆底肌取多的，收藏和买过的菜合在一起', () => {
  const base = M.createState({ dueDate: DUE });
  const mine = viaFile(base);
  const other = viaFile(base);
  M.addPelvicSet(mine, '2026-10-12');
  M.addPelvicSet(other, '2026-10-12');
  M.addPelvicSet(other, '2026-10-12');
  M.addPelvicSet(other, '2026-10-11');
  mine.meals.favorites.push('fish-soup');
  other.meals.favorites.push('fish-soup', 'egg-custard');
  other.meals.bought['2026-10-12'] = ['鸡蛋'];
  mine.meals.bought['2026-10-12'] = ['牛奶'];
  const s = Mg.merge(mine, viaFile(other)).state;
  eq(s.pelvic.days, { '2026-10-11': 1, '2026-10-12': 2 });
  eq(s.meals.favorites, ['fish-soup', 'egg-custard']);
  eq(s.meals.bought['2026-10-12'].sort(), ['牛奶', '鸡蛋'].sort());
});

test('合并：保存时记下哪条什么时候改的，只是换了字段顺序不算改', () => {
  const t0 = Date.now() - 60e3;
  const s = viaFile(fullState());
  Mg.track(s, t0);
  eq([s.edits, s.baby.edits], [{}, {}], '刚读出来只记个底');
  const logId = s.baby.logs[0].id;
  M.upsertWeight(s, '2026-10-10', 56.8);
  s.journal[0] = Object.fromEntries(Object.entries(s.journal[0]).reverse());
  s.profile.height = 162;
  Bb.togglePaper(s.baby, 'cert', '2026-08-20');
  Bb.removeLog(s.baby, logId);
  Mg.track(s, t0 + 1000);
  eq(Object.keys(s.edits).sort(), ['info:height', 'weight:2026-10-10']);
  eq(Object.keys(s.baby.edits), ['paper:cert'], '随机编号的记录删掉时有删过的标记，不用记时间');
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '10:00', pee: true }, tAt('2026-10-12', '12:00')));
  Mg.track(s, t0 + 1500);
  eq(Object.keys(s.baby.edits), ['paper:cert'], '新记一条也不用');
  s.baby.logs[0].note = '改一下';
  Mg.track(s, t0 + 1500);
  eq(s.baby.edits[`log:${s.baby.logs[0].id}`], t0 + 1500, '改过的要记');
  Mg.track(s, t0 + 2000);
  eq(s.edits['weight:2026-10-10'], t0 + 1000, '没再改就不动');
  const copy = viaFile(s);
  Mg.track(copy, t0 + 3000);
  Mg.track(copy, t0 + 4000);
  eq(copy.edits, s.edits, '换了一份数据重新记底，时间跟着文件走');
  const preg = viaFile(M.createState({ dueDate: DUE }));
  Mg.track(preg, t0);
  preg.baby = newborn();
  Mg.track(preg, t0 + 5000);
  ok(preg.baby.edits['info:birthDate'] === t0 + 5000 && preg.baby.edits['growth:2026-08-15'] === t0 + 5000, '宝宝刚出生，每样都算新记的');
});

test('合并：两边都改过的同一条取后改的那边，合回去两台就一样了', () => {
  const t0 = Date.now() - 60e3;
  const base = M.createState({ dueDate: DUE });
  const e = J.add(base, { mood: 'calm', text: '原来的', date: '2026-10-11' }, '2026-10-12', Date.UTC(2026, 9, 11, 1));
  M.upsertWeight(base, '2026-10-10', 56.2);
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  J.update(dad, e.id, { mood: 'happy', text: '爸爸改的', date: '2026-10-11' });
  M.upsertWeight(dad, '2026-10-10', 56);
  Mg.track(dad, t0 + 1000);
  M.upsertWeight(mine, '2026-10-10', 56.4);
  Mg.track(mine, t0 + 2000);
  const r = Mg.merge(mine, viaFile(dad));
  eq([r.state.journal[0].text, r.state.weights[0].kg], ['爸爸改的', 56.4], '心情是爸爸后改的，体重是这台后改的');
  eq([statOf(r, 'journal'), statOf(r, 'weight')], [stat('journal', 0, 1, 0, 0), stat('weight', 0, 0, 0, 1)]);
  const back = Mg.merge(viaFile(dad), viaFile(r.state));
  eq([back.state.journal[0].text, back.state.weights[0].kg], ['爸爸改的', 56.4], '对方合回去也一样');
  const again = Mg.merge(r.state, viaFile(back.state));
  eq([again.added, again.updated, again.dropped, again.kept], [0, 0, 0, 0], '两台一样了');
});

test('合并：疫苗、办证这些，对方后来去掉的跟着去掉，这台后来去掉的不加回来', () => {
  const t0 = Date.now() - 60e3;
  const base = viaFile(fullState());
  Bb.togglePaper(base.baby, 'cert', '2026-08-20');
  Bb.togglePaper(base.baby, 'hukou', '2026-08-22');
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  Bb.togglePaper(dad.baby, 'cert', '2026-10-12');
  Bb.togglePaper(dad.baby, 'insure', '2026-09-01');
  Mg.track(dad, t0 + 1000);
  Bb.togglePaper(mine.baby, 'hukou', '2026-10-12');
  Mg.track(mine, t0 + 2000);
  const r = Mg.merge(mine, viaFile(dad));
  eq(Object.keys(r.state.baby.papers), ['insure']);
  eq(statOf(r, 'paper'), stat('paper', 1, 0, 1, 0));
  eq(Object.keys(Mg.merge(viaFile(dad), viaFile(r.state)).state.baby.papers), ['insure'], '对方那台合回去也一样');
});

test('合并：预产期、宝宝的出生信息一项一项比，后改的那边算', () => {
  const t0 = Date.now() - 60e3;
  const base = M.createState({ dueDate: DUE, preWeight: 52 });
  base.baby = newborn();
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  dad.profile.dueDate = '2027-02-01';
  dad.baby.birthDate = '2026-08-16';
  Mg.track(dad, t0 + 1000);
  mine.profile.nickname = '豆豆';
  mine.baby.name = '小豆';
  Mg.track(mine, t0 + 2000);
  const r = Mg.merge(mine, viaFile(dad));
  eq([r.state.profile.dueDate, r.state.profile.nickname, r.state.baby.birthDate, r.state.baby.name], ['2027-02-01', '豆豆', '2026-08-16', '小豆']);
  const notes = r.notes.map(zh).join();
  ok(/预产期不一样，用的是对方后来改的/.test(notes) && /出生日期不一样，用的是对方后来改的/.test(notes), notes);
  eq([statOf(r, 'profile'), statOf(r, 'birth')], [stat('profile', 0, 1, 0, 0, 'item'), stat('birth', 0, 1, 0, 0, 'item')]);
});

test('合并：上万条记录，保存时比一遍、合并都不慢', () => {
  const s = viaFile(fullState());
  const t = tAt('2026-08-15', '08:00');
  for (let i = 0; i < 10000; i += 1) s.baby.logs.push({ id: `di-${i.toString(36)}x`, type: 'diaper', start: t + i * 5 * MINUTE, note: '', pee: true, poo: false, color: '' });
  const big = viaFile(s);
  let at = Date.now();
  Mg.track(big);
  big.baby.logs[5].note = '改一条';
  Mg.track(big);
  const trackMs = Date.now() - at;
  const dad = viaFile(big);
  Bb.removeLog(dad.baby, dad.baby.logs[9].id);
  at = Date.now();
  const r = Mg.merge(big, viaFile(dad));
  const mergeMs = Date.now() - at;
  ok(trackMs < 300 && mergeMs < 1500, `保存时比一遍 ${trackMs}ms，合并 ${mergeMs}ms`);
  eq([r.dropped, r.state.baby.logs.length], [1, 10000]);
});

test('合并：食谱换过的菜、收藏、买菜清单、忌口、收藏和不想听的故事，加的去掉的都跟着同步；餐后几小时测按后改的', () => {
  const t0 = Date.now() - 60e3;
  const base = viaFile(M.createState({ dueDate: DUE }));
  base.meals.favorites = ['fish-soup', 'egg-custard'];
  base.meals.bought = { '2026-10-12': ['鸡蛋', '牛奶'] };
  base.meals.days = { '2026-10-12': { 'lunch-main': 'fish-soup' } };
  base.stories.favorites = ['prose-01'];
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  dad.meals.favorites = ['fish-soup'];
  dad.meals.bought['2026-10-12'] = ['鸡蛋'];
  dad.meals.days['2026-10-12']['lunch-main'] = 'egg-custard';
  dad.meals.avoid = ['spicy'];
  dad.stories.blocked = ['prose-03'];
  dad.prefs.glucoseAfter = 1;
  Mg.track(dad, t0 + 1000);
  mine.stories.favorites = ['prose-01', 'prose-02'];
  Mg.track(mine, t0 + 2000);
  const r = Mg.merge(mine, viaFile(dad));
  const s = r.state;
  eq([s.meals.favorites, s.meals.bought['2026-10-12'], s.meals.days['2026-10-12']['lunch-main'], s.meals.avoid],
    [['fish-soup'], ['鸡蛋'], 'egg-custard', ['spicy']], '爸爸取消的收藏、取消的勾、换的菜、加的忌口');
  eq([s.stories.favorites, s.stories.blocked, s.prefs.glucoseAfter], [['prose-01', 'prose-02'], ['prose-03'], 1], '故事的收藏两边的都在，不想听的加上了，餐后改成 1 小时');
  eq([statOf(r, 'fav').dropped, statOf(r, 'bought').dropped, statOf(r, 'menu').updated, statOf(r, 'glucoseAfter').updated], [1, 1, 1, 1]);
  const back = Mg.merge(viaFile(dad), viaFile(s)).state;
  eq([back.meals.favorites, back.stories.favorites], [['fish-soup'], ['prose-01', 'prose-02']], '爸爸那台合回去：取消的收藏不会被加回来');
  eq(Object.keys(mine.edits).filter((k) => /^(story-fav|fav|avoid|bought|menu|info:glucoseAfter)/.test(k)), ['story-fav:prose-02'], '保存时记下故事收藏改的时间');
});

test('合并：旧备份没有删过的标记照样能合；标记半年后清掉，最多留 500 个', () => {
  const old = clone(M.createState({ dueDate: DUE }));
  delete old.removed;
  M.upsertWeight(old, '2026-10-01', 55);
  const parsed = M.normalize(clone(old));
  eq(parsed.removed, {});
  eq(Mg.merge(M.createState({ dueDate: DUE }), parsed).added, 1);
  const today = D.today();
  eq(Object.keys(Mg.clean({
    a: { on: today, sig: '0a1b2c3d' },
    b: { on: D.addDays(today, -220), sig: '0a1b2c3d' },
    c: { on: today, sig: 'xyz' },
    d: null,
  })), ['a']);
  // 按整月过期（北京时间）：10 月 12 日往前半年是 4 月 15 日，4 月整月都留着，3 月的整月不要
  const now = Date.UTC(2026, 9, 12, 12);
  eq(Object.keys(Mg.clean({
    aprilFirst: { on: '2026-04-01', at: Date.UTC(2026, 2, 31, 16), sig: '0a1b2c3d' },
    marchLast: { on: '2026-03-31', at: Date.UTC(2026, 2, 31, 15, 59), sig: '0a1b2c3d' },
    oldApril: { on: '2026-04-01', sig: '0a1b2c3d' },
    oldMarch: { on: '2026-03-31', sig: '0a1b2c3d' },
  }, now)), ['aprilFirst', 'oldApril']);
  const store = {};
  for (let i = 0; i < 505; i += 1) Mg.drop(store, `k:${i}`, { i });
  eq([Object.keys(store).length, 'k:0' in store, 'k:504' in store], [500, false, true]);
});

// ---------- 云同步：分文件 ----------

const Sy = globalThis.Baby.sync;

/** 一份有改过的时间、删过的标记的记录：妈妈这边的在这个月和上个月，宝宝那边的在这个月（都按现在算，不会过期） */
function withChanges() {
  const s = viaFile(fullState());
  const now = Date.now();
  const lastMonth = now - 40 * 86400e3;
  // 拼回来时按月份先后读：先写上个月的，键的先后才对得上
  s.edits['bp:x'] = lastMonth;
  s.edits['weight:2026-10-10'] = now;
  s.removed['journal:y'] = { on: D.dayOf(lastMonth), at: lastMonth, sig: '0a1b2c3d' };
  s.baby.edits['growth:2026-09-15'] = now;
  s.baby.removed['log:z'] = { on: D.dayOf(now), at: now, sig: '1a2b3c4d' };
  return viaFile(s);
}

test('云同步：流水按月放进 records-YYYY-MM.json，改过的时间、删过的标记按月放进 changes-YYYY-MM.json，其它在 main.json；拼回来和原来一样', () => {
  const s = withChanges();
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-09-30', time: '23:30', pee: true }, tAt('2026-10-12', '12:00')));
  const parts = Sy.split(s);
  const months = [...new Set([...s.baby.logs.map((l) => D.monthOf(l.start)), ...s.kicks.map((k) => D.monthOf(k.start)),
    ...['journal', 'bp', 'glucose', 'weights'].flatMap((k) => s[k].map((x) => x.date.slice(0, 7)))])].sort();
  const changeMonths = [D.monthOf(Date.now() - 40 * 86400e3), D.monthOf(Date.now())];
  eq(Object.keys(parts), ['main.json', ...months.map((m) => `records-${m}.json`), ...changeMonths.map((m) => `changes-${m}.json`)]);
  const main = JSON.parse(parts['main.json']);
  eq([main.format, ['journal', 'bp', 'glucose', 'weights', 'kicks', 'edits', 'removed'].filter((k) => k in main), ['logs', 'edits', 'removed'].filter((k) => k in main.baby)], [2, [], []],
    'main.json 写着格式版本，不放流水、改过的时间、删过的标记');
  ok(!/"pee"/.test(parts['main.json']) && main.meds.length && main.contractions.length && main.baby.growth.length, '日常记录在按月的文件里，用药、宫缩、生长这些还在 main.json');
  const oct = JSON.parse(parts['records-2026-10.json']);
  eq(Object.keys(oct), ['baby_logs', 'journal', 'bp', 'glucose', 'weights', 'kicks'], '一个月的文件里，每样一个键');
  eq(oct.baby_logs.map((l) => l.id), s.baby.logs.filter((l) => D.monthOf(l.start) === '2026-10').map((l) => l.id));
  const thisMonth = JSON.parse(parts[`changes-${changeMonths[1]}.json`]);
  eq(thisMonth, { mummy: { edits: { 'weight:2026-10-10': s.edits['weight:2026-10-10'] }, removed: {} },
    baby: { edits: { 'growth:2026-09-15': s.baby.edits['growth:2026-09-15'] }, removed: { 'log:z': s.baby.removed['log:z'] } } }, '妈妈的在 mummy，宝宝的在 baby');
  eq(JSON.parse(parts[`changes-${changeMonths[0]}.json`]), { mummy: { edits: { 'bp:x': s.edits['bp:x'] }, removed: { 'journal:y': s.removed['journal:y'] } } }, '宝宝那边这个月没有就不写');
  eq(Sy.join(parts), s);
  const preg = viaFile(M.createState({ dueDate: DUE }));
  eq(Object.keys(Sy.split(preg)), ['main.json'], '刚开始用、什么都没记只有一个文件');
  eq(Sy.join(Sy.split(preg)), preg);
  eq(Sy.join({ 'records-2026-10.json': '{}' }), null, '没有 main.json 拼不出来');
  eq([Sy.formatOf(parts['main.json']), Sy.formatOf('{"profile":{}}')], [2, 1]);
});

test('云同步：以前整份写在一起的 main.json 照样读得出来，和新格式的文件放在一起也不重复', () => {
  const s = withChanges();
  const legacy = JSON.stringify({ app: 'honey-pot', ...Mg.shareable(s) });
  eq(Sy.formatOf(legacy), 1);
  eq(Sy.join({ 'main.json': legacy }), s, '流水、改过的时间、删过的标记都在里面');
  eq(Sy.join({ ...Sy.split(s), 'main.json': legacy }), s, '按月的文件里也有：不重复');
});

test('云同步、本机存储都按北京时间分月：月底最后一分钟算这个月，下个月零点算下个月', () => {
  const s = viaFile(fullState());
  s.baby.logs = [Date.UTC(2026, 9, 31, 15, 59), Date.UTC(2026, 9, 31, 16, 0)].map((start, i) => ({ id: `dp-${i}`, type: 'diaper', start, pee: true, poo: false, color: '', note: '' }));
  s.kicks = [];
  eq(Object.keys(Bb.byMonth(s.baby.logs)), ['2026-10', '2026-11'], '本机存储');
  eq(Object.keys(Sy.split(s)).filter((n) => n.startsWith('records-')), ['records-2026-10.json', 'records-2026-11.json'], '云同步');
  eq(JSON.parse(Sy.split(s)['records-2026-11.json']), { baby_logs: [s.baby.logs[1]] }, '只写有的');
  eq([D.monthOf(Date.UTC(2026, 11, 31, 16)), D.monthOf(Date.UTC(2026, 11, 31, 15, 59, 59, 999))], ['2027-01', '2026-12'], '跨年');
});

test('云同步：只传变了的文件，某个月的记录全删了就删掉那个文件', () => {
  const s = viaFile(fullState());
  const files = {};
  const sync = () => {
    const parts = Sy.split(s);
    const c = Sy.changes(parts, files);
    c.upload.forEach((n) => { files[n] = { sha: 'x', hash: Sy.fingerprint(n, parts[n]) }; });
    c.remove.forEach((n) => { delete files[n]; });
    return c;
  };
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-08-20', time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
  const aug = s.baby.logs.find((l) => D.monthOf(l.start) === '2026-08');
  const month = 'records-2026-10.json';
  eq(sync(), { upload: ['main.json', 'records-2026-08.json', month], remove: [] }, '第一次全传');
  eq(sync(), { upload: [], remove: [] }, '没变就不传');
  s.baby.logs.find((l) => D.monthOf(l.start) === '2026-10').note = '改一下';
  eq(sync(), { upload: [month], remove: [] }, '改了一条日常记录只传那个月');
  M.upsertWeight(s, '2026-10-11', 56);
  eq(sync(), { upload: [month], remove: [] }, '记了体重也只传那个月');
  s.meds[0].note = '饭后吃';
  eq(sync(), { upload: ['main.json'], remove: [] }, '改了用药只传 main.json');
  s.prefs.storyCardHidden = '2026-10-12';
  s.prefs.lastBackup = '2026-10-12';
  s.notified['x'] = '2026-10-12';
  s.stories.rate = 1.2;
  s.stories.done['prose-01'] = '2026-10-11';
  eq(sync(), { upload: [], remove: [] }, '只是这台设备自己的设置、弹过的提醒、故事读到哪、语速变了：不传');
  s.prefs.glucoseAfter = s.prefs.glucoseAfter === 1 ? 2 : 1;
  eq(sync().upload, ['main.json'], '餐后几小时测血糖两台共用，改了要传');
  s.meals.avoid = ['spicy'];
  eq(sync().upload, ['main.json'], '忌口改了要传');
  s.stories.favorites.push('prose-02');
  eq(sync().upload, ['main.json'], '收藏的故事改了要传');
  s.journal[0] = Object.fromEntries(Object.entries(s.journal[0]).reverse());
  s.baby.logs[0] = { ...s.baby.logs[0], extra: '' };
  eq(sync(), { upload: [], remove: [] }, '只是字段顺序变了、多了个空字段：内容一样不传');
  Bb.removeLog(s.baby, aug.id);
  eq(sync(), { upload: [`changes-${D.monthOf(Date.now())}.json`], remove: ['records-2026-08.json'] }, '那个月没有记录了：删掉文件，删过的标记在这个月的 changes');
  files['README.md'] = { sha: 'y', hash: 'z' };
  files['logs-2026-10.json'] = { sha: 'y', hash: 'z' };
  eq(Sy.changes(Sy.split(s), files).remove, [], '别的文件不碰');
  ok(Sy.hash('a') !== Sy.hash('b') && Sy.hash('蜜罐') === Sy.hash('蜜罐'), '指纹');
});

test('云同步：main.json 里内置的产检、待产包带不带说明文字算同一份，只存编号的拼回来一样', () => {
  const s = viaFile(fullState());
  const parts = Sy.split(s);
  const slimText = parts['main.json'];
  const fullText = JSON.stringify({ ...JSON.parse(slimText), checkups: s.checkups, bag: s.bag });
  ok(slimText.length < fullText.length - 2000, `main.json 里省掉了说明文字：${fullText.length} → ${slimText.length}`);
  eq(Sy.join({ ...parts, 'main.json': fullText }), s, '带说明文字的写法拼回来也一样');
  eq(Sy.changes(parts, { 'main.json': { sha: 'x', hash: Sy.fingerprint('main.json', fullText) } }).upload.includes('main.json'), false, '云端是带说明文字的写法、内容一样：不传');
  const edited = JSON.parse(slimText);
  edited.checkups.find((c) => c.id === 'nt').title = '改过的名字';
  ok(Sy.fingerprint('main.json', JSON.stringify(edited)) !== Sy.fingerprint('main.json', slimText), '用户改过的算变了');
  edited.checkups.find((c) => c.id === 'nt').title = 'NT 检查';
  eq(Sy.fingerprint('main.json', JSON.stringify(edited)), Sy.fingerprint('main.json', slimText), '改回和内置一样的算没改');
});

// 同步的总表（merge.js 的 SCHEMA）：一个字段一行，[路径, 怎么办]
const schemaLeaves = (schema, prefix = '') => Object.entries(schema)
  .flatMap(([k, p]) => (typeof p === 'object' ? schemaLeaves(p, `${prefix}${k}.`) : [[`${prefix}${k}`, p]]));
const dataPaths = (v, schema, prefix = '') => Object.keys(v).flatMap((k) => (schema && typeof schema[k] === 'object' && v[k] && typeof v[k] === 'object'
  ? dataPaths(v[k], schema[k], `${prefix}${k}.`) : [`${prefix}${k}`]));
const setPath = (o, path, value) => {
  const keys = path.split('.');
  keys.slice(0, -1).reduce((x, k) => x[k], o)[keys[keys.length - 1]] = value;
};

test('同步的总表：数据里每个字段都写在表里，表里写的数据里都有', () => {
  const s = viaFile(fullState());
  const inData = dataPaths(s, Mg.SCHEMA).sort();
  const inSchema = schemaLeaves(Mg.SCHEMA).map(([p]) => p).sort();
  eq(inData.filter((p) => !inSchema.includes(p)), [], '数据里有、表里没写（新加的字段要在 SCHEMA 里写明同步不同步）');
  eq(inSchema.filter((p) => !inData.includes(p)), [], '表里写了、数据里没有');
});

test('同步的总表：表里说要同步的，合并时都有合法；合法也都在表里', () => {
  const leaves = schemaLeaves(Mg.SCHEMA);
  const POLICIES = ['list', 'map', 'flat', 'field', 'max', 'meta', 'device'];
  eq(leaves.filter(([, p]) => !POLICIES.includes(p)), [], '没见过的写法');
  const by = (pred) => leaves.filter(([path, p]) => pred(path, p)).map(([path]) => path).sort();
  const S = Mg.STRATEGIES;
  eq(by((path, p) => p === 'list' && !path.includes('.')), [...S.list].sort(), '孕期的记录');
  eq(by((path, p) => p === 'list' && path.startsWith('baby.')), [...S['baby.list']].sort(), '宝宝的记录');
  eq(by((path, p) => p === 'map'), [...S['baby.map']].sort(), '宝宝的 { 编号: 值 }');
  eq(by((path, p) => p === 'flat'), [...S.flat].sort(), '拍平了合的');
  eq(by((path, p) => p === 'max'), [...S.max].sort(), '取多的');
  eq([...new Set(by((path, p) => p === 'field').map((path) => path.split('.')[0]))].sort(), [...S.field].sort(), '按改的时间一项一项合的');
});

test('同步的总表：每台设备自己的东西一样都不上传，新手机恢复时都用初始值', () => {
  const s = viaFile(fullState());
  const device = schemaLeaves(Mg.SCHEMA).filter(([, p]) => p === 'device').map(([path]) => path);
  ok(device.length >= 10, `只有 ${device.length} 项`);
  device.forEach((path) => setPath(s, path, `私有-${path}`));
  const parts = Sy.split(s);
  eq(Object.values(parts).filter((t) => t.includes('私有-')).length, 0, '上传的文件里一样都没有');
  const fresh = M.createState(s.profile, '2026-10-12');
  const restored = Mg.withDevice(s, fresh);
  eq(device.filter((path) => path.split('.').reduce((x, k) => x[k], restored) !== path.split('.').reduce((x, k) => x[k], fresh)), [], '恢复时都换成初始值');
  schemaLeaves(Mg.SCHEMA).filter(([, p]) => p === 'field').forEach(([path]) => {
    const t = viaFile(fullState());
    setPath(t, path, `共用-${path}`);
    ok(Sy.split(t)['main.json'].includes(`共用-${path}`), `${path} 要上传`);
  });
});

test('同步的总表：表里没写的字段照样上传，新手机恢复时也带着', () => {
  const s = viaFile(fullState());
  s.newThing = { a: 1 };
  s.prefs.newPref = '新设置';
  s.baby.newBabyThing = 'x';
  const main = JSON.parse(Sy.split(s)['main.json']);
  eq([main.newThing, main.prefs.newPref, main.baby.newBabyThing, 'installHintHidden' in main.prefs], [{ a: 1 }, '新设置', 'x', false]);
  const restored = Mg.withDevice(s, M.createState(s.profile, '2026-10-12'));
  eq([restored.newThing, restored.prefs.newPref], [{ a: 1 }, '新设置']);
});

test('合并：删了已经同步出去、再撤销，不会被同步又删掉；删了又原样重记的也一样', () => {
  const t0 = Date.now() - 60e3;
  const base = viaFile(M.createState({ dueDate: DUE }));
  const e = J.add(base, { mood: 'calm', text: '一', date: '2026-10-10' }, '2026-10-12', Date.UTC(2026, 9, 10, 1));
  M.upsertWeight(base, '2026-10-10', 56.2);
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  const removed = J.remove(mine, e.id);
  M.removeWeight(mine, '2026-10-10');
  Mg.track(mine, Date.now());
  const dad2 = Mg.merge(dad, viaFile(mine), { converge: true }).state;
  eq([dad2.journal.length, dad2.weights.length], [0, 0], '爸爸那台跟着删了');
  mine.journal.splice(removed.index, 0, removed.entry);
  M.upsertWeight(mine, '2026-10-10', 56.2);
  Mg.track(mine, Date.now() + 1000);
  const r = Mg.merge(mine, viaFile(dad2), { converge: true });
  eq([r.state.journal.map((x) => x.id), r.state.weights.length], [[e.id], 1], '这台撤销的、重记的都还在');
  const back = Mg.merge(viaFile(dad2), viaFile(r.state), { converge: true });
  eq([back.state.journal.map((x) => x.id), back.state.weights.length], [[e.id], 1], '爸爸那台也拿回来了');
});

test('云同步：分不出先后的冲突，两台选同一个，不再来回提交；合并家人的文件还是以这台为准', () => {
  const a = viaFile(M.createState({ dueDate: '2027-01-29' }));
  const b = viaFile(M.createState({ dueDate: '2027-02-02' }));
  J.add(a, { mood: 'calm', text: '妈妈写的', date: '2026-10-10' }, '2026-10-12', Date.UTC(2026, 9, 10, 1));
  b.journal = [{ ...a.journal[0], text: '同一条，爸爸那边的字不一样' }];
  const ab = Mg.merge(a, viaFile(b), { converge: true }).state;
  const ba = Mg.merge(b, viaFile(a), { converge: true }).state;
  eq([ab.profile.dueDate, ab.journal[0].text], [ba.profile.dueDate, ba.journal[0].text], '两台选的一样');
  eq(Sy.fingerprint('main.json', Sy.split(ab)['main.json']), Sy.fingerprint('main.json', Sy.split(ba)['main.json']), '两台的文件一样，不会再传');
  eq([Mg.merge(a, viaFile(b)).state.profile.dueDate, Mg.merge(b, viaFile(a)).state.profile.dueDate], ['2027-01-29', '2027-02-02'], '合并家人的文件：以这台为准');
});

test('合并：清空宫缩、清除宝宝信息，同步后不会被带回来；撤销了的也不会被再清掉', () => {
  const t0 = Date.now() - 60e3;
  const base = viaFile(fullState());
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  ok(mine.contractions.length > 0 && mine.baby, '先有宫缩和宝宝');
  M.clearContractions(mine);
  const baby = M.clearBaby(mine, Date.now());
  Mg.track(mine, Date.now());
  const r = Mg.merge(mine, viaFile(dad), { converge: true });
  eq([r.state.contractions.length, r.state.baby], [0, null], '爸爸那台的不会把它们带回来');
  const d = Mg.merge(viaFile(dad), viaFile(r.state), { converge: true });
  eq([d.state.contractions.length, d.state.baby, statOf(d, 'babyAll').dropped], [0, null, 1], '爸爸那台跟着清掉');
  M.restoreBaby(mine, baby, Date.now() + 1000);
  const r2 = Mg.merge(mine, viaFile(d.state), { converge: true });
  ok(r2.state.baby && r2.state.baby.logs.length === baby.logs.length, '撤销清除以后，不会被同步再清掉');
  ok(Mg.merge(viaFile(d.state), viaFile(r2.state), { converge: true }).state.baby, '爸爸那台也拿回来');
});

test('备份提醒：只记宝宝的、只记心情日记的也会提醒', () => {
  const s = M.createState({ dueDate: DUE }, '2026-08-01');
  s.baby = newborn();
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
  ok(M.backupReminder(s, '2026-10-12'), '宝宝的日常记录');
  const t = M.createState({ dueDate: DUE }, '2026-08-01');
  J.add(t, { mood: 'calm', text: '', date: '2026-10-10' }, '2026-10-12', Date.UTC(2026, 9, 10, 1));
  ok(M.backupReminder(t, '2026-10-12'), '心情日记');
  eq(M.backupReminder(M.createState({ dueDate: DUE }, '2026-08-01'), '2026-10-12'), null, '什么都没记就不提醒');
});

test('宝宝日常：按时间范围找的结果和一条条看的一样（每天小结、一周、下次喂奶、正在计时）', () => {
  const b = newborn('2026-08-15');
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const t0 = tAt('2026-09-10', '00:00');
  for (let i = 0; i < 900; i += 1) {
    const start = t0 + Math.floor(rand() * 32 * 86400) * 1000;
    const kind = ['breast', 'bottle', 'diaper', 'sleep', 'food'][Math.floor(rand() * 5)];
    const id = `x-${i.toString(36)}`;
    if (kind === 'sleep') b.logs.push({ id, type: 'sleep', start, end: start + Math.floor(rand() * 10 * 3600) * 1000, note: '' });
    else if (kind === 'breast') b.logs.push({ id, type: 'breast', start, end: start + 900000, left: 400, right: 300, side: null, since: null, note: '' });
    else if (kind === 'bottle') b.logs.push({ id, type: 'bottle', start, ml: 90, milk: 'formula', note: '' });
    else if (kind === 'diaper') b.logs.push({ id, type: 'diaper', start, pee: true, poo: rand() < 0.3, color: '', note: '' });
    else b.logs.push({ id, type: 'food', start, items: '米粉', amount: '', note: '' });
  }
  b.logs.push({ id: 'x-open', type: 'sleep', start: tAt('2026-10-09', '21:00'), end: null, note: '' });
  const s = Bb.normalize(JSON.parse(JSON.stringify(b)));
  const now = tAt('2026-10-12', '15:30');
  // 以前的写法：每条都看一遍
  const dayOfMs = (ms) => D.localISO(new Date(ms));
  const refDay = (date) => {
    const logs = s.logs.filter((l) => dayOfMs(l.start) === date).reverse();
    const from = Bb.dayStart(date);
    const to = Bb.dayStart(D.addDays(date, 1));
    const sleepMs = s.logs.filter((l) => l.type === 'sleep')
      .reduce((n, l) => n + Math.max(0, Math.min(l.end ?? now, Math.min(to, now)) - Math.max(l.start, from)), 0);
    const feeds = s.logs.filter((l) => (l.type === 'breast' || l.type === 'bottle') && l.start <= now);
    return { ids: logs.map((l) => l.id), sleepMin: Math.round(sleepMs / 60000), lastFeed: feeds.length ? feeds[feeds.length - 1].start : null };
  };
  for (let i = 0; i < 34; i += 1) {
    const date = D.addDays('2026-09-09', i);
    const got = Bb.daySummary(s, date, now);
    eq({ ids: got.logs.map((l) => l.id), sleepMin: got.sleepMin, lastFeed: got.lastFeed }, refDay(date), date);
  }
  eq(Bb.weekSummary(s, '2026-10-12', now).map((d) => d.sleepMin), Array.from({ length: 7 }, (_, i) => refDay(D.addDays('2026-10-06', i)).sleepMin), '一周');
  eq(Bb.running(s, 'sleep').id, 'x-open', '正在睡的');
  const starts = s.logs.filter((l) => (l.type === 'breast' || l.type === 'bottle') && l.start <= now && l.start > now - 24 * 3600000).map((l) => l.start);
  const got = Bb.nextFeed({ ...s, logs: s.logs.filter((l) => l.id !== 'x-open') }, now);
  ok(starts.length < 3 || got === null || got.at > starts[starts.length - 1], '下次喂奶在最后一次之后');
  const removed = Bb.removeLog(s, s.logs[10].id);
  Bb.addLog(s, Bb.readLog('diaper', { date: '2026-09-10', time: '00:05', pee: true }, now));
  Bb.restoreLog(s, removed);
  ok(s.logs.every((l, i) => i === 0 || s.logs[i - 1].start <= l.start), '撤销删除以后还是按时间排着');
});

test('存奶：超过 200 袋时留最新的', () => {
  const b = newborn();
  for (let i = 0; i < 230; i += 1) b.stash.push({ id: `st-${i.toString(36)}x`, ml: 100, at: Date.UTC(2026, 6, 1) + i * 3600e3, place: 'freezer', thawedAt: null });
  const n = Bb.normalize(JSON.parse(JSON.stringify(b)));
  eq([n.stash.length, n.stash[0].id, n.stash[199].id], [200, `st-${(30).toString(36)}x`, `st-${(229).toString(36)}x`]);
});

test('合并：盆底肌每次憋几秒按后改的', () => {
  const t0 = Date.now() - 60e3;
  const base = viaFile(M.createState({ dueDate: DUE }));
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  dad.pelvic.hold = 8;
  Mg.track(dad, t0 + 1000);
  const r = Mg.merge(mine, viaFile(dad));
  eq([r.state.pelvic.hold, statOf(r, 'pelvicHold').updated], [8, 1]);
  const minesFiles = Object.fromEntries(Object.entries(Sy.split(mine)).map(([n, text]) => [n, { hash: Sy.fingerprint(n, text) }]));
  eq(Sy.changes(Sy.split(dad), minesFiles).upload.filter((n) => !n.startsWith('changes-')), ['main.json'], '改了要传（改的时间在这个月的 changes 里）');
});

test('云同步：每台设备自己的东西不上传，云端只有要同步的', () => {
  const s = viaFile(fullState());
  Object.assign(s.prefs, { glucoseAfter: 1, installHintHidden: true, lastBackup: '2026-10-01', storyCardHidden: '2026-10-11' });
  s.notified = { 'ck-nt': '2026-10-10' };
  Object.assign(s.stories, { favorites: ['prose-01'], blocked: ['prose-03'], rate: 0.75, done: { 'prose-02': '2026-10-11' }, voices: { zh: '婷婷', en: '' } });
  const main = JSON.parse(Sy.split(s)['main.json']);
  eq([main.prefs, main.stories, 'notified' in main], [{ glucoseAfter: 1 }, { favorites: ['prose-01'], blocked: ['prose-03'] }, false]);
  ok(!/installHintHidden|lastBackup|婷婷|ck-nt|prose-02/.test(Sy.split(s)['main.json']), '设备自己的设置、提醒、读到哪、声音都不在里面');
  const back = Sy.join(Sy.split(s));
  eq([back.prefs.glucoseAfter, back.prefs.installHintHidden, back.stories.favorites, back.stories.rate, back.notified], [1, false, ['prose-01'], 0.9, {}], '拉下来缺的补成默认值');
  const r = Mg.merge(s, back);
  eq([r.state.prefs, r.state.stories, r.state.notified], [s.prefs, s.stories, s.notified], '合并时这台的留着');
});

test('云同步：新手机恢复时，每台设备自己的东西用这台的初始值，只带共用的', () => {
  const s = viaFile(fullState());
  Object.assign(s.prefs, { glucoseAfter: 1, installHintHidden: true, lastBackup: '2026-10-01', storyCardHidden: '2026-10-11', moodCareHidden: '2026-10-05', since: '2026-05-01' });
  s.notified = { 'ck-nt': '2026-10-10' };
  Object.assign(s.stories, { favorites: ['prose-01'], blocked: ['prose-03'], rate: 0.75, big: true, done: { 'prose-02': '2026-10-11' }, voices: { zh: '婷婷', en: '' } });
  const r = Sy.forThisDevice(Sy.join(Sy.split(s)), '2026-10-12');
  eq(r.prefs, { glucoseAfter: 1, since: '2026-10-12', lastBackup: null, backupNudged: null, installHintHidden: false, storyCardHidden: null, moodCareHidden: null });
  eq([r.notified, r.stories.favorites, r.stories.blocked, r.stories.rate, r.stories.big, r.stories.done, r.stories.voices],
    [{}, ['prose-01'], ['prose-03'], 0.9, false, {}, { zh: '', en: '' }]);
  eq([r.weights, r.baby.logs.length, r.journal.length], [s.weights, s.baby.logs.length, s.journal.length], '记录都在');
});

test('合并：撤销删除再保存，删过的标记就去掉了', () => {
  const s = viaFile(fullState());
  Mg.track(s);
  const w = M.removeWeight(s, '2026-10-10');
  const log = Bb.removeLog(s.baby, s.baby.logs[0].id);
  Mg.track(s);
  ok(s.removed['weight:2026-10-10'] && s.baby.removed[`log:${log.entry.id}`], '删了有标记');
  s.weights.push(w);
  Bb.restoreLog(s.baby, log);
  Mg.track(s);
  eq([s.removed, s.baby.removed], [{}, {}], '撤销后保存，标记去掉');
});

test('合并：删掉的「第一次」、自费疫苗留标记，旧文件带不回来；撤销以后两台都还在', () => {
  const t0 = Date.now() - 60e3;
  const base = viaFile(fullState());
  const mo = Bb.addMoment(base.baby, '第一次去公园', '2026-10-01');
  const xv = Bb.addExtraVaccine(base.baby, { name: '13 价肺炎', date: '2026-10-05', done: true });
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  const m = Bb.removeMoment(mine.baby, mo.id);
  const x = Bb.removeExtraVaccine(mine.baby, xv.id);
  Mg.track(mine, t0 + 1000);
  ok(mine.baby.removed[`moment:${mo.id}`] && mine.baby.removed[`xv:${xv.id}`], '删了有标记');
  const r = Mg.merge(mine, viaFile(dad), { converge: true }).state;
  eq([r.baby.moments.some((v) => v.id === mo.id), r.baby.extraVaccines.some((v) => v.id === xv.id)], [false, false], '对方没删的旧文件不会带回来');
  const dad2 = Mg.merge(dad, viaFile(mine), { converge: true }).state;
  eq([dad2.baby.moments.some((v) => v.id === mo.id), dad2.baby.extraVaccines.some((v) => v.id === xv.id)], [false, false], '对方跟着删了');
  mine.baby.moments.splice(m.index, 0, m.item);
  mine.baby.extraVaccines.splice(x.index, 0, x.item);
  Mg.track(mine, Date.now() + 1000);
  eq(mine.baby.removed, {}, '撤销后保存，标记去掉');
  const r2 = Mg.merge(mine, viaFile(dad2), { converge: true }).state;
  eq([r2.baby.moments.some((v) => v.id === mo.id), r2.baby.extraVaccines.some((v) => v.id === xv.id)], [true, true], '撤销了的不会被对方的标记再删掉');
  const back = Mg.merge(viaFile(dad2), viaFile(r2), { converge: true }).state;
  eq([back.baby.moments.some((v) => v.id === mo.id), back.baby.extraVaccines.some((v) => v.id === xv.id)], [true, true], '对方也拿回来了');
});

test('云同步：没变的月份不下载也合得对', () => {
  const t0 = Date.now() - 60e3;
  const base = viaFile(fullState());
  const t = tAt('2026-09-01', '08:00');
  for (let i = 0; i < 5; i += 1) Bb.addLog(base.baby, Bb.readLog('diaper', { date: '2026-09-01', time: `0${i + 1}:00`, pee: true }, t + 86400e3));
  const mine = viaFile(base);
  const dad = viaFile(base);
  Mg.track(mine, t0);
  Mg.track(dad, t0);
  const before = Sy.split(dad);
  Bb.addLog(dad.baby, Bb.readLog('bottle', { date: '2026-10-12', time: '09:30', ml: '90', milk: 'formula' }, tAt('2026-10-12', '12:00')));
  Mg.track(dad, t0 + 1000);
  const after = Sy.split(dad);
  const changed = Object.keys(after).filter((n) => after[n] !== before[n]);
  eq(changed, ['records-2026-10.json'], '爸爸记了一瓶奶只动了十月的文件');
  const texts = { 'main.json': Sy.split(mine)['main.json'] };
  changed.forEach((n) => { texts[n] = after[n]; });
  const r = Mg.merge(mine, Sy.join(texts));
  eq([r.added, r.dropped, r.state.baby.logs.length], [1, 0, mine.baby.logs.length + 1], '九月的没下载，也没被当成删掉');
});

test('合并：两边都没记改过的时间时，疫苗、体检的「约了」「打完了」互相补上', () => {
  const mine = viaFile(fullState());
  const dad = viaFile(mine);
  Bb.setVaccine(mine.baby, 'bcg', { booked: '2026-10-13' });
  Bb.setVaccine(dad.baby, 'bcg', { done: '2026-10-14' });
  Bb.setExam(mine.baby, 'visit', { done: '2026-08-20' });
  Bb.setExam(dad.baby, 'visit', { booked: '2026-08-19' });
  const b = Mg.merge(mine, viaFile(dad)).state.baby;
  eq([b.vaccines.bcg.booked, b.vaccines.bcg.done, b.exams.visit.done, b.exams.visit.booked], ['2026-10-13', '2026-10-14', '2026-08-20', '2026-08-19']);
});

test('合并：改过的时间最多记 3000 条，多了丢最早的', () => {
  const now = Date.UTC(2026, 9, 12);
  const raw = Object.fromEntries(Array.from({ length: 3005 }, (_, i) => [`weight:k${i}`, now - (i + 1) * 1000]));
  const out = Mg.cleanEdits(raw, now);
  eq([Object.keys(out).length, 'weight:k0' in out, 'weight:k3004' in out, 'weight:k2999' in out], [3000, true, false, true]);
});

test('合并：时钟快了的手机记的改动时间，超过 1 天就不信；半年前那个月以前的整月不留', () => {
  const now = Date.UTC(2026, 9, 12, 12);
  const DAY = 86400000;
  const out = Mg.cleanEdits({
    'weight:soon': now + DAY,
    'weight:ahead': now + DAY + 1,
    'weight:old': now - 180 * DAY,
    'weight:april': Date.UTC(2026, 2, 31, 16),
    'weight:march': Date.UTC(2026, 2, 31, 15, 59),
    'weight:bad': 'x',
  }, now);
  eq(Object.keys(out).sort(), ['weight:april', 'weight:old', 'weight:soon'],
    '快 1 天以内照留（时区、手机时间差一点），再快就丢掉；半年前是 4 月 15 日，北京时间 4 月整月都留、3 月的不要');
});

test('合并：老格式的删除标记只记了哪天，按那天零点算', () => {
  const base = () => {
    const s = viaFile(M.createState({ dueDate: DUE }));
    M.upsertWeight(s, '2026-10-10', 56.2);
    return s;
  };
  const other = viaFile(M.createState({ dueDate: DUE }));
  other.removed['weight:2026-10-10'] = { on: '2026-10-11', sig: Mg.sign(base().weights[0]) };
  const before = base();
  before.edits['weight:2026-10-10'] = new Date('2026-10-10T20:00:00').getTime();
  const after = base();
  after.edits['weight:2026-10-10'] = new Date('2026-10-11T08:00:00').getTime();
  eq([Mg.merge(before, other).state.weights.length, Mg.merge(after, other).state.weights.length], [0, 1], '零点以前改的跟着删，零点以后改的留着');
});

// ---------- 多语言 ----------

const I18N = globalThis.Baby.i18n;
const ZH = globalThis.Baby.lang.zh;

test('多语言：t() 按键取话、换参数，也认 msg()；词典里没有的原样返回', () => {
  eq(I18N.t('bag.duplicate', { name: '保温杯' }), '「保温杯」已经在清单里了');
  eq(I18N.t(I18N.msg('bag.duplicate', { name: '保温杯' })), '「保温杯」已经在清单里了');
  eq(I18N.msg('due.missing'), { key: 'due.missing' }, '核心逻辑返回的只有键和参数');
  eq(I18N.t('bp.sys', { min: 60 }), '高压（收缩压）填 60–{max} 之间的整数', '少给的参数留着，一眼看得出');
  eq([I18N.t('给这次产检起个名字吧'), I18N.t('toString'), I18N.t(''), I18N.t(null)], ['给这次产检起个名字吧', 'toString', '', ''], '本来就是一句话的照原样');
});

test('多语言：代码里用到的键词典里都有，词典里的都用得上', () => {
  const sources = [...PAGE.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((src) => src.startsWith('js/') && !src.startsWith('js/vendor/'))
    .map((src) => readFile(src)).join('\n');
  const used = [...sources.matchAll(/\b(?:msg|t)\(\s*'([^']+)'/g)].map((m) => m[1]);
  ok(used.length > 50, `找到的键太少：${used.length}`);
  const missing = used.filter((k) => !Object.prototype.hasOwnProperty.call(ZH, k));
  ok(!missing.length, `词典里没有：${missing.join('、')}`);
  // 合并预览：每样东西的编号（core/merge.js 的几张表和 tally 的）都有名字，加了、改了、删了每种单位都有
  const merge = readFile('js/core/merge.js');
  const tags = [...merge.matchAll(/^\s+\['([\w-]+)', '\w+'[,\]]/gm), ...merge.matchAll(/tag: '([\w-]+)'/g), ...merge.matchAll(/tally\(ctx\.stats, '([\w-]+)'/g)].map((m) => m[1]);
  ok(tags.length > 30, `找到的编号太少：${tags.length}`);
  const what = tags.map((tag) => `merge.what.${tag}`);
  const counts = ['added', 'updated', 'dropped'].flatMap((k) => ['entry', 'item', 'copy'].map((u) => `merge.${k}.${u}`));
  const unnamed = [...what, ...counts].filter((k) => !ZH[k]);
  ok(!unnamed.length, `合并预览缺名字：${unnamed.join('、')}`);
  const unused = Object.keys(ZH).filter((k) => !used.includes(k) && !what.includes(k) && !counts.includes(k) && !sources.includes(`'${k}'`));
  ok(!unused.length, `词典里没用上的：${unused.join('、')}`);
});

// 已经搬完的文件：给人看的话都在 lang/zh.js，代码里（注释除外）不再写中文。搬完一个加一个；
// 解析用户输入、B 超报告的正则本来就要认中文（斤、厘米、胎盘……），这样的文件不放进来
const NO_CHINESE = ['js/core/i18n.js', 'js/core/merge.js', 'js/core/storage.js', 'js/core/sync.js'];

test('多语言：搬完的文件里不再写中文，注释除外', () => {
  const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
  for (const file of NO_CHINESE) {
    const code = readFile(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    const hits = code.split('\n').filter((line) => CJK.test(line)).map((line) => line.trim());
    ok(!hits.length, `${file} 里还有中文，挪进 lang/zh.js：${hits.join(' | ')}`);
  }
});

test('校验：填错时的提示（核心逻辑里的）', () => {
  const T = '2026-10-12';
  const now = tAt(T, '20:00');
  const cases = [
    [M.medError({ name: '', start: '2026-10-01' }, T), '写一下药或补剂的名字'],
    [M.medError({ name: '叶酸', start: '2026-10-01', end: '2026-1-5' }, T), '结束日期格式不对，重新选一下'],
    [M.medError({ name: '叶酸', start: '2026-10-05', end: '2026-10-01' }, T), '结束日期不能早于开始日期'],
    [M.bpError({ date: '', sys: '120', dia: '80' }, T), '选一下日期'],
    [M.bpError({ date: '2026-10-13', sys: '120', dia: '80' }, T), '日期不能晚于今天'],
    [M.glucoseError({ date: '', slot: 'fasting', value: '5' }, T), '选一下日期'],
    [M.glucoseError({ date: '2026-10-13', slot: 'fasting', value: '5' }, T), '日期不能晚于今天'],
    [M.glucoseError({ date: T, slot: 'brunch', value: '5' }, T), '选一下是什么时候测的'],
    [M.usError({ date: '', values: {} }, T), '选一下检查日期'],
    [M.usError({ date: '2026-10-13', values: {} }, T), '日期不能晚于今天'],
    [Bb.birthError({ sex: '', birthDate: T, birthTime: '' }, T, DUE), '选一下是男宝还是女宝'],
    [Bb.birthError({ sex: 'girl', birthDate: '', birthTime: '' }, T, DUE), '选一下出生日期'],
    [Bb.birthError({ sex: 'girl', birthDate: '2026-10-13', birthTime: '' }, T, DUE), '出生日期不能晚于今天'],
    [Bb.birthError({ sex: 'girl', birthDate: '2026-10-10', birthTime: '8点' }, T, DUE), '出生时间填成 08:30 这样'],
    [Bb.readLog('nap', { date: T, time: '08:00' }, now).error, '记的是什么？'],
    [Bb.readLog('bottle', { date: '', time: '08:00', ml: '90' }, now).error, '选一下日期和时间'],
    [Bb.readLog('bottle', { date: T, time: '21:00', ml: '90' }, now).error, '时间不能晚于现在'],
    [Bb.readLog('food', { date: T, time: '08:00', text: ' ' }, now).error, '吃了什么？写一下'],
    [Bb.readLog('breast', { date: T, time: '08:00', left: '0', right: '' }, now).error, '两边一共喂了几分钟？填 1–120 之间的数'],
    [Bb.readLog('sleep', { date: T, time: '19:00', endTime: '20:30' }, now).error, '醒来的时间不能晚于现在'],
  ];
  cases.forEach(([got, want], i) => eq(zh(got), want, `第 ${i + 1} 条`));
});

// ---------- 本机存储：日常记录按月存进 IndexedDB ----------

function fakeLocalStorage() {
  const m = new Map();
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
  };
}
// 假的 IndexedDB：写入先排着，done() 当作写好了，fail() 当作写不进去
function fakeStore() {
  const data = {};
  const jobs = [];
  return {
    data,
    jobs,
    reads: 0,
    failRead: false,
    read(months) {
      this.reads += 1;
      return this.failRead ? Promise.reject(new Error('读不出来')) : Promise.resolve(Object.fromEntries(months.map((m) => [m, data[m]])));
    },
    keys() { return this.failRead ? Promise.reject(new Error('读不出来')) : Promise.resolve(Object.keys(data).filter((k) => !k.startsWith('unreadable:'))); },
    write(changes) { return new Promise((resolve, reject) => jobs.push({ changes, resolve, reject })); },
    done() {
      const job = jobs.shift();
      for (const [m, v] of Object.entries(job.changes)) {
        if (v === '[]') delete data[m];
        else data[m] = v;
      }
      job.resolve();
      drainMicrotasks();
    },
    fail() {
      jobs.shift().reject(new Error('写不进去'));
      drainMicrotasks();
    },
    clear(all = false) {
      Object.keys(data).filter((k) => all || !k.startsWith('unreadable:')).forEach((k) => delete data[k]);
      return Promise.resolve();
    },
    stash(stamp) {
      Object.keys(data).filter((k) => !k.startsWith('unreadable:')).forEach((k) => {
        data[`unreadable:${stamp}:${k}`] = data[k];
        delete data[k];
      });
      return Promise.resolve();
    },
  };
}
// 本机存储的测试：每条用一份新的假 localStorage，跑完（不管通没通过）都换回去、存储模块也重置，
// 前一条中途失败不会把状态带进后面的
function storageTest(name, fn) {
  test(name, () => {
    const saved = globalThis.localStorage;
    globalThis.localStorage = fakeLocalStorage();
    try {
      fn();
    } finally {
      S.useStore(undefined);
      if (saved === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = saved;
    }
  });
}
const MONTHS = `${S.KEY2}:months`;
const PENDING = `${S.KEY2}:pending`;
const moved = (LS) => JSON.parse(LS.getItem(S.KEY2));
const keysOf = (raw) => Object.keys(JSON.parse(raw || '{}')).sort();
const settle = (p) => {
  let out;
  let err;
  p.then((v) => { out = v; }, (e) => { err = e; });
  drainMicrotasks();
  if (err) throw err;
  return out;
};
// 老办法存下，再搬进假的 IndexedDB；搬的时候没改，就不会再写
function moveIn(box, s) {
  S.save(s);
  const moving = S.migrate(() => s);
  box.done();
  return settle(moving);
}
function threeMonths() {
  const s = fullState();
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-08-20', time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-09-15', time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
  return s;
}

test('日常记录按北京时间的月份分组只有一份：本机存储和云同步分出来的月份一样', () => {
  const b = newborn('2026-01-15');
  // UTC 10 月 31 日 16:00 是北京时间 11 月 1 日零点：两边都算到十一月
  const edge = Date.UTC(2026, 9, 31, 16, 0);
  b.logs = [{ id: 'dp-a', type: 'diaper', start: edge - 60e3, pee: true, poo: false, color: '', note: '' }, { id: 'dp-b', type: 'diaper', start: edge, pee: true, poo: false, color: '', note: '' }];
  eq(Object.keys(Bb.byMonth(b.logs)), ['2026-10', '2026-11']);
  const s = fullState();
  s.baby = b;
  eq(JSON.parse(Sy.split(s)['records-2026-11.json']).baby_logs.map((l) => l.id), ['dp-b'], '云同步的文件按同样的月份');
});

storageTest('本机存储：日常记录按月搬进 IndexedDB；搬的时候新记的也不丢，没写完就关掉也不丢', () => {
  const LS = fakeLocalStorage();
  globalThis.localStorage = LS;
  const box = fakeStore();
  S.useStore(box);
  S.save(threeMonths());
  let app = S.load();
  ok(!S.inIndexedDB() && 'logs' in JSON.parse(LS.getItem(S.KEY)).baby, '还没搬：日常记录在 localStorage 里');
  const moving = S.migrate(() => app);
  Bb.addLog(app.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '10:00', poo: true }, tAt('2026-10-12', '12:00')));
  S.save(app);
  box.done();
  ok(settle(moving) && S.inIndexedDB(), '搬好了');
  ok(!('logs' in moved(LS).baby) && JSON.parse(LS.getItem(S.KEY)).movedTo === S.KEY2, '其余的记录换到 v2，不再带日常记录；v1 只留个记号');
  eq(M.normalize(JSON.parse(LS.getItem(S.KEY))), null, '老版本的蜜罐读 v1：当成没有记录，不会把日常记录当成空的存回去');
  eq([keysOf(LS.getItem(MONTHS)), keysOf(LS.getItem(PENDING)), Object.keys(box.data).sort()],
    [['2026-08', '2026-09', '2026-10'], ['2026-10'], ['2026-08', '2026-09', '2026-10']], '三个月都进了 IndexedDB；搬的时候新记的十月先在暂存里');
  S.useStore(box);
  const reopened = S.load();
  ok(S.isPartial(reopened), '重新打开：八月、九月要去 IndexedDB 取');
  app = settle(S.complete(reopened));
  eq([app.baby.logs.length, box.reads, S.isPartial(app)], [4, 1, false], '补齐了，搬的时候新记的那条也在');
  box.done();
  eq([LS.getItem(PENDING), keysOf(LS.getItem(MONTHS))], [null, ['2026-08', '2026-09', '2026-10']], '十月写进去以后暂存删掉');
  eq(JSON.stringify(settle(S.complete(S.load())).baby.logs), JSON.stringify(app.baby.logs), '再打开一次，记录一样');
});

storageTest('本机存储：只写改了的月份；写不进去就留在暂存里，打开时以暂存为准；删光的月份也删掉', () => {
  const LS = globalThis.localStorage;
  const box = fakeStore();
  S.useStore(box);
  const app = threeMonths();
  ok(moveIn(box, app) && box.jobs.length === 0, '搬好了，没有要补写的');
  Bb.addLog(app.baby, Bb.readLog('diaper', { date: '2026-09-16', time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
  S.save(app);
  eq([box.jobs.length, Object.keys(box.jobs[0].changes)], [1, ['2026-09']], '加了一条九月的：只写九月');
  box.fail();
  eq(keysOf(LS.getItem(PENDING)), ['2026-09'], '写不进去：留在暂存里');
  S.useStore(box);
  const back = settle(S.complete(S.load()));
  eq(back.baby.logs.filter((l) => Bb.dayOf(l.start).startsWith('2026-09')).length, 2, '打开时用暂存里的九月');
  S.resume();
  eq(Object.keys(box.jobs[0].changes), ['2026-09'], '打开时把没写完的九月再写一次');
  box.fail();
  S.save(back);
  eq(box.jobs.length, 0, '没改就不写');
  const aug = back.baby.logs.find((l) => Bb.dayOf(l.start).startsWith('2026-08'));
  Bb.removeLog(back.baby, aug.id);
  S.save(back);
  eq(box.jobs[0].changes, { '2026-08': '[]' }, '八月删光了');
  box.done();
  ok(!('2026-08' in box.data) && !keysOf(LS.getItem(MONTHS)).includes('2026-08') && keysOf(LS.getItem(PENDING)).join() === '2026-09', '八月从 IndexedDB 和目录里去掉；九月还在暂存里');
});

storageTest('本机存储：合并家人的记录时主记录存不下，保留原来的月份暂存，可以重试', () => {
  const LS = fakeLocalStorage();
  const box = fakeStore();
  const mine = threeMonths();
  globalThis.localStorage = LS;
  S.useStore(box);
  ok(moveIn(box, mine), '日常记录已搬进 IndexedDB');
  const addDiaper = (s, date) => Bb.addLog(s.baby,
    Bb.readLog('diaper', { date, time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
  addDiaper(mine, '2026-09-16');
  S.save(mine);
  box.fail();
  const other = JSON.parse(JSON.stringify(mine));
  addDiaper(other, '2026-09-17');
  M.upsertWeight(other, '2026-10-12', 57);
  const merged = Mg.merge(mine, other).state;
  const saved = new Map(LS.m);
  const { setItem } = LS;
  LS.setItem = (key, value) => {
    if (key === S.KEY2) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  ok(!S.save(merged), '主记录写入失败');
  LS.setItem = setItem;
  ok(LS.m.size === saved.size && [...saved].every(([key, value]) => LS.getItem(key) === value),
    '之前未写进 IndexedDB 的九月暂存和主记录都保留');
  eq(box.jobs.length, 0, '失败的合并没有排进 IndexedDB');
  ok(!S.changedElsewhere(), '其他标签页无需重载这次失败的合并');
  ok(S.save(merged), '可以重试');
  box.done();
  S.useStore(box);
  const reopened = settle(S.complete(S.load()));
  eq(reopened.weights, merged.weights, '重试后读回合并后的体重');
  eq(reopened.baby.logs, merged.baby.logs, '重试后读回两边的日常记录');
});

storageTest('本机存储：IndexedDB 读不出来时只存其余的记录、不碰月份；找不到的月份记下来提示', () => {
  const LS = globalThis.localStorage;
  const box = fakeStore();
  S.useStore(box);
  moveIn(box, threeMonths());
  const before = [LS.getItem(MONTHS), LS.getItem(PENDING), JSON.stringify(box.data)];
  S.useStore(box);
  box.failRead = true;
  const st = S.load();
  let failed = false;
  try {
    settle(S.complete(st));
  } catch (e) {
    failed = true;
  }
  ok(failed && S.isBroken(), '读不出来：报错，进「坏了」状态');
  M.upsertWeight(st, '2026-10-12', 57);
  ok(S.save(st) && moved(LS).weights.some((w) => w.kg === 57), '其余的记录照样存');
  eq([LS.getItem(MONTHS), LS.getItem(PENDING), JSON.stringify(box.data), box.jobs.length], [...before, 0], '月份一点没动');
  box.failRead = false;
  delete box.data['2026-09'];
  S.useStore(box);
  const got = settle(S.complete(S.load()));
  eq([S.isBroken(), S.lostMonths(), got.baby.logs.length], [false, ['2026-09'], 2], '九月在 IndexedDB 里找不到了：记下来，用剩下的');
  S.useStore(box);
  settle(S.complete(S.load()));
  eq([S.lostMonths(), keysOf(LS.getItem(MONTHS)).includes('2026-09')], [[], false], '目录里去掉了，再打开不再提示');
});

storageTest('本机存储：月份目录坏了或不见了，按 IndexedDB 里实际有的月份重建，存的时候不会把整月盖掉', () => {
  const LS = globalThis.localStorage;
  for (const bad of ['{坏了', '[]', null]) {
    const box = fakeStore();
    S.useStore(box);
    const s = threeMonths();
    moveIn(box, s);
    Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '11:00', pee: true }, tAt('2026-10-12', '12:00')));
    S.save(s);
    const months = JSON.stringify(box.data);
    if (bad == null) LS.removeItem(MONTHS);
    else LS.setItem(MONTHS, bad);
    S.useStore(box);
    const st = S.load();
    ok(S.isPartial(st), `目录是 ${bad}：先当成缺了月份，不当成没有`);
    M.upsertWeight(st, '2026-10-12', 57);
    S.save(st);
    eq([box.jobs.length, JSON.stringify(box.data)], [1, months], `目录是 ${bad}：补齐之前存一次，IndexedDB 里的月份不动`);
    const full = settle(S.complete(st));
    eq([full.baby.logs.length, keysOf(LS.getItem(MONTHS)), S.lostMonths()], [4, ['2026-08', '2026-09'], []], `目录是 ${bad}：补齐了，目录按 IndexedDB 重建好，暂存里还没写进去的十月也在`);
    Bb.addLog(full.baby, Bb.readLog('diaper', { date: '2026-09-16', time: '09:00', pee: true }, tAt('2026-10-12', '12:00')));
    S.save(full);
    while (box.jobs.length) box.done();
    eq([JSON.parse(box.data['2026-09']).length, keysOf(LS.getItem(MONTHS)), LS.getItem(PENDING)], [2, ['2026-08', '2026-09', '2026-10'], null],
      `目录是 ${bad}：之后在九月加一条，九月原来的那条还在；十月写进去以后也进了目录`);
  }
});

storageTest('本机存储：重建月份目录时，别的标签页刚写进去的月份不会被从目录里抹掉', () => {
  const LS = globalThis.localStorage;
  const box = fakeStore();
  S.useStore(box);
  moveIn(box, threeMonths());
  LS.setItem(MONTHS, '{坏了');
  S.useStore(box);
  const st = S.load();
  ok(S.isPartial(st), '前提：目录坏了，要重建');
  // 这个标签页在 IndexedDB 里读月份的时候，别的标签页写进了十一月，并且重写了目录
  const nov = JSON.stringify([{ id: 'di-other', type: 'diaper', start: tAt('2026-11-02', '09:00'), note: '', pee: true, poo: false, color: '' }]);
  const read = box.read.bind(box);
  box.read = (months) => {
    box.data['2026-11'] = nov;
    LS.setItem(MONTHS, JSON.stringify({ '2026-11': `${nov.length}:${globalThis.Baby.util.hash(nov)}` }));
    return read(months);
  };
  settle(S.complete(st));
  box.read = read;
  eq(keysOf(LS.getItem(MONTHS)), ['2026-08', '2026-09', '2026-10', '2026-11'], '目录里有读到的三个月，也有别的标签页刚写的十一月');
  S.useStore(box);
  eq(settle(S.complete(S.load())).baby.logs.some((l) => l.id === 'di-other'), true, '再打开：十一月那条也读回来了');
});

storageTest('本机存储：暂存坏了，已经写进 IndexedDB 的月份照样读回来，存的时候也不盖掉', () => {
  const LS = globalThis.localStorage;
  const box = fakeStore();
  S.useStore(box);
  moveIn(box, threeMonths());
  const months = JSON.stringify(box.data);
  LS.setItem(PENDING, '{坏了');
  S.useStore(box);
  const st = S.load();
  ok(S.isPartial(st), '暂存坏了：当成没有暂存，月份照常去 IndexedDB 取');
  const full = settle(S.complete(st));
  eq([full.baby.logs.length, S.isBroken(), S.lostMonths()], [3, false, []], '三个月的记录都读回来了');
  M.upsertWeight(full, '2026-10-12', 57);
  ok(S.save(full) && box.jobs.length === 0 && JSON.stringify(box.data) === months, '存一次：没改的月份不写，IndexedDB 不动');
});

storageTest('本机存储：其余的记录（v2）坏了，另存一份读不出来的副本；之后重新建记录存下，IndexedDB 里的月份也留着不删；再坏一次也不盖掉上一次的', () => {
  const LS = globalThis.localStorage;
  const box = fakeStore();
  S.useStore(box);
  const s = threeMonths();
  moveIn(box, s);
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '11:00', pee: true }, tAt('2026-10-12', '12:00')));
  S.save(s);
  box.fail();
  const months = JSON.stringify(box.data);
  const index = LS.getItem(MONTHS);
  const pending = LS.getItem(PENDING);
  ok(pending, '前提：新记的十月还在暂存里，没进 IndexedDB');
  LS.setItem(S.KEY2, '{坏了');
  S.useStore(box);
  eq(S.load(), null, '读不出来：当成没有记录');
  eq([LS.getItem(`${S.KEY}:unreadable`), LS.getItem(`${MONTHS}:unreadable`), LS.getItem(`${PENDING}:unreadable`), JSON.stringify(box.data)],
    ['{坏了', index, pending, months], '坏的那份、月份目录、暂存都另存了，IndexedDB 没动');
  const fresh = threeMonths();
  S.save(fresh);
  const stampOf = (k) => k.split(':')[1];
  const first = stampOf(Object.keys(box.data)[0]);
  const kept = Object.fromEntries(Object.entries(JSON.parse(months)).map(([m, v]) => [`unreadable:${first}:${m}`, v]));
  eq(box.data, kept, '重新建了记录存一次：原来的月份改名留着，没有删');
  eq([LS.getItem(`${S.KEY}:unreadable:${first}`), LS.getItem(`${MONTHS}:unreadable:${first}`), LS.getItem(`${PENDING}:unreadable:${first}`), LS.getItem(`${S.KEY}:unreadable`)],
    ['{坏了', index, pending, null], '另存的副本也挪到同一个编号下，原处空出来');
  const moving = S.migrate(() => fresh);
  box.done();
  ok(settle(moving), '新记录照常搬进 IndexedDB');
  ok(Object.entries(kept).every(([k, v]) => box.data[k] === v) && keysOf(LS.getItem(MONTHS)).join() === '2026-08,2026-09,2026-10', '新记的同一个月不会盖掉留着的那份');
  S.useStore(box);
  eq(settle(S.complete(S.load())).baby.logs.length, 3, '再打开：只读新的月份，留着的那份不混进来');

  // 又坏了一次：上一次留下的一点不动，这次的另起一个编号
  const second = JSON.stringify(Object.fromEntries(Object.entries(box.data).filter(([k]) => !k.startsWith('unreadable:'))));
  LS.setItem(S.KEY2, '{又坏了');
  S.useStore(box);
  eq(S.load(), null);
  S.save(threeMonths());
  const stamps = [...new Set(Object.keys(box.data).map(stampOf))];
  const next = stamps.find((x) => x !== first);
  ok(stamps.length === 2 && Object.entries(kept).every(([k, v]) => box.data[k] === v), '第一次留下的月份还在');
  eq(Object.fromEntries(Object.entries(box.data).filter(([k]) => stampOf(k) === next).map(([k, v]) => [k.split(':')[2], v])), JSON.parse(second), '这次的月份另起编号留着');
  eq([LS.getItem(`${S.KEY}:unreadable:${first}`), LS.getItem(`${S.KEY}:unreadable:${next}`)], ['{坏了', '{又坏了'], '两次坏的那份都留着');

  const cleared = M.clearBaby(fresh, Date.now());
  S.save(fresh);
  ok(cleared && Object.keys(box.data).length === 6 && Object.keys(box.data).every((k) => k.startsWith('unreadable:')), '只是清除宝宝信息：留着的不删');
  S.clear();
  eq([Object.keys(box.data), [...LS.m.keys()].filter((k) => k.includes('unreadable'))], [[], []], '清空全部：用户确认过找不回来，留着的和另存的副本都删');
});

storageTest('本机存储：别的标签页改了才算变了；清除宝宝、清空全部时月份一起删；没有 IndexedDB 就一直用老办法', () => {
  const LS = globalThis.localStorage;
  const box = fakeStore();
  S.useStore(box);
  const s = threeMonths();
  moveIn(box, s);
  Bb.addLog(s.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '11:00', pee: true }, tAt('2026-10-12', '12:00')));
  S.save(s);
  ok(!S.changedElsewhere() && LS.getItem(PENDING), '自己存的不算');
  box.done();
  ok(!S.changedElsewhere() && LS.getItem(PENDING) === null, '暂存挪进 IndexedDB 了，内容没变，不算');
  const other = moved(LS);
  other.weights = [];
  LS.setItem(S.KEY2, JSON.stringify(other));
  ok(S.changedElsewhere(), '别的标签页改了其余的记录');
  const fresh = S.load();
  ok(!S.changedElsewhere() && !S.isPartial(fresh) && box.reads === 0, '读过就不算了；月份都认得，不用再去 IndexedDB 取');
  const cleared = M.clearBaby(fresh, Date.now());
  S.save(fresh);
  ok(cleared && LS.getItem(S.KEY2) === null && LS.getItem(MONTHS) === null && LS.getItem(PENDING) === null && !Object.keys(box.data).length && !S.inIndexedDB()
    && JSON.parse(LS.getItem(S.KEY)).baby === null, '清除宝宝信息：回到 v1，月份目录、暂存、IndexedDB 都清掉');
  M.restoreBaby(fresh, cleared, Date.now());
  S.save(fresh);
  ok('logs' in JSON.parse(LS.getItem(S.KEY)).baby, '撤销了：先按老办法存回 localStorage');
  moveIn(box, fresh);
  S.clear();
  ok(LS.getItem(S.KEY) === null && LS.getItem(S.KEY2) === null && LS.getItem(MONTHS) === null && !Object.keys(box.data).length, '清空全部：都删掉');
  S.useStore(null);
  const plain = threeMonths();
  S.save(plain);
  ok(settle(S.migrate(() => plain)) === false && 'logs' in JSON.parse(LS.getItem(S.KEY)).baby, '没有 IndexedDB：不搬');
  S.useStore(undefined);
  delete globalThis.localStorage;
});

storageTest('本机存储：别的标签页改了的月份还没取回来时存一次，不会把它写回旧的；清空以后之前的写入写完也不再动目录', () => {
  globalThis.localStorage = fakeLocalStorage();
  const LS = globalThis.localStorage;
  const box = fakeStore();
  S.useStore(box);
  const mine = threeMonths();
  moveIn(box, mine);
  const sep = JSON.parse(box.data['2026-09']);
  sep.push({ ...sep[0], id: 'dp-other', start: sep[0].start + 3600000 });
  box.data['2026-09'] = JSON.stringify(sep);
  const index = JSON.parse(LS.getItem(MONTHS));
  index['2026-09'] = `${box.data['2026-09'].length}:other`;
  LS.setItem(MONTHS, JSON.stringify(index));
  const reloading = S.load();
  ok(S.isPartial(reloading), '别的标签页把九月写进了 IndexedDB：要去取');
  M.upsertWeight(mine, '2026-10-12', 57.5);
  S.save(mine);
  eq([box.jobs.length, LS.getItem(PENDING)], [0, null], '取回来之前存一次：九月不动');
  eq(settle(S.complete(reloading)).baby.logs.some((l) => l.id === 'dp-other'), true, '取回来就有别的标签页记的那条');
  Bb.addLog(mine.baby, Bb.readLog('diaper', { date: '2026-10-12', time: '12:00', pee: true }, tAt('2026-10-12', '13:00')));
  S.save(mine);
  S.clear();
  box.done();
  eq([LS.getItem(MONTHS), LS.getItem(PENDING)], [null, null], '清空以后，之前发出去的写入写完了也不会把目录写回来');
  S.useStore(undefined);
  delete globalThis.localStorage;
});

print(`\n${passed} 通过，${failures.length} 失败`);
if (failures.length) {
  print(failures.join('\n'));
  throw new Error('有测试没通过');
}
