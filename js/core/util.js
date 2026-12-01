(function () {
  'use strict';
  // 几个核心模块都要用的小工具，最先加载
  const Baby = globalThis.Baby || (globalThis.Baby = {});

  const pad = (n) => String(n).padStart(2, '0');
  /** 字符串去掉首尾空白、截到 max 个字；不是字符串就是 '' */
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const isBlank = (v) => v == null || String(v).trim() === '';
  const isClock = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  /** 毫秒时间戳 */
  const isTime = (v) => Number.isFinite(v) && v > 0;
  /** 手填的十进制数：最多 3 位整数、2 位小数，中文逗号当小数点；别的写法（1e1、0x10、多位小数）都不认，返回 null */
  const decimal = (s) => {
    const t = String(s ?? '').trim().replace(/[,，]/, '.');
    return /^\d{1,3}(\.\d{1,2})?$/.test(t) ? Number(t) : null;
  };
  /**
   * 数字或者用户填的字（逗号当小数点）；认不出来是 NaN。空的（''、null）是 0，和 Number() 一样：
   * 要区分「没填」的先用 isBlank（表单都这么做）；读旧记录时空着的一边当 0，记录不会被丢掉
   */
  const toNumber = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').trim().replace(/[,，]/, '.')));
  const newId = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const byStart = (a, b) => a.start - b.start;
  /** 按 date（YYYY-MM-DD）从早到晚 */
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  /** 撤销删除：放回原来的位置 */
  const putBack = (list, index, item) => { list.splice(index, 0, item); };

  /** FNV-1a（32 位）：同一个日期、编号总挑出同一个结果 */
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  Baby.util = { pad, text, isBlank, isClock, isTime, decimal, toNumber, newId, byStart, byDate, putBack, hash };
})();
