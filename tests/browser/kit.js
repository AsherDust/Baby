// 各个测试页共用的小工具，紧跟在 guard.js 后面加载：记结果、等一会儿、读提示条，以及记录存在哪个键。
// 各页的 iframe 窗口、文档用 let 声明成 w、d，这里的函数用到时再去拿（顶层的 let 在页面的几段脚本之间是共用的）
const KEY = 'honey-pot:v1';
const out = [];
// 测试页可以在每次记结果时多写一行（records 写 HLOG，run.sh 没通过时会打出来）
let logTail = () => '';

/** 把结果写进 #out：run.sh 按 PASS / FAIL 计数，页面最后写出 DONE 才算跑完 */
function show(head = 'RUNNING') {
  const el = document.getElementById('out');
  const tail = logTail();
  if (el) el.textContent = `${head}\n${out.join('\n')}${tail ? `\n${tail}` : ''}`;
}

/** 记一条结果；没通过时带上 extra，方便看现场 */
function log(ok, name, extra = '') {
  out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra && !ok ? ` — ${extra}` : ''}`);
  show();
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 页面提示条上的字，空白压成一个空格 */
const toastText = () => d.getElementById('toast').textContent.replace(/\s+/g, ' ').trim();
