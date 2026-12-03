(function () {
  'use strict';
  // 提示条、保存、导出文件、读表单
  const { dates: D, content: C, model: M, baby: Bb, babyBook: BB, storage: S, calendar: Cal, art: A, i18n: { t }, app } = globalThis.Baby;
  const { toastBox, esc, kg, notifyPermission, isTouch, ui, GL_TAGS, glText, render } = app;

  // ---------- 提示条 ----------

  // 打开的弹窗之外的内容点不到也看不见，要放进最上面那个弹窗里
  const topLayer = () => [...document.querySelectorAll('dialog[open]')].pop() || document.body;

  let toastTimer = 0;
  /**
   * 小蜜蜂提示条。undo 给一个「撤销」按钮；button 换成别的按钮，例如 { label: '更新', action: 'reload-app' }；
   * tone 为 'oops' 时是出错，换成担心的蜜蜂
   */
  function toast(message, undo, button, tone = 'cheer') {
    const host = topLayer();
    if (toastBox.parentNode !== host) host.appendChild(toastBox);
    ui.undo = undo || null;
    const btn = button ? `<button type="button" class="toast-btn" data-action="${button.action}">${esc(button.label)}</button>`
      : undo ? '<button type="button" class="toast-btn" data-action="undo">撤销</button>' : '';
    toastBox.innerHTML = `
      <div class="toast toast-${tone}" role="${tone === 'oops' ? 'alert' : 'status'}">
        <span class="toast-bee">${tone === 'oops' ? A.beeWorried : A.bee}</span>
        <span class="toast-msg">${esc(message)}</span>
        ${btn}
      </div>`;
    toastBox.classList.add('show');
    toastHeld = false;
    hideToastIn(button ? 10000 : undo ? 6000 : 3200);
  }

  // 鼠标停在提示上、键盘焦点在「撤销」上时先不收起，离开后至少再留 2 秒。
  // 手指点不算：手机上点过的地方会一直算「悬停」
  let toastEnds = 0;
  let toastHeld = false;
  function hideToastIn(ms) {
    clearTimeout(toastTimer);
    toastEnds = Date.now() + ms;
    toastTimer = setTimeout(() => {
      if (toastHeld) return;
      toastBox.classList.remove('show');
      ui.undo = null;
    }, ms);
  }
  const holdToast = () => { toastHeld = true; };
  const releaseToast = () => {
    toastHeld = false;
    if (toastBox.classList.contains('show')) hideToastIn(Math.max(2000, toastEnds - Date.now()));
  };
  toastBox.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') holdToast(); });
  toastBox.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !toastBox.contains(document.activeElement)) releaseToast(); });
  toastBox.addEventListener('focusin', holdToast);
  toastBox.addEventListener('focusout', (e) => { if (!toastBox.contains(e.relatedTarget)) releaseToast(); });

  /** 出错的提示条；message 是一句话，或者核心逻辑返回的 msg() */
  const oops = (message) => toast(t(message), null, null, 'oops');

  const said = {};
  /** 同一件事几种说法轮着用，免得每次都一样；{baby} 换成宝宝小名，其它 {名字} 从 vars 里取 */
  function say(key, vars = {}) {
    const list = C.CHEERS[key];
    said[key] = ((said[key] ?? -1) + 1) % list.length;
    const baby = (app.state && app.state.profile.nickname) || '宝宝';
    return list[said[key]].replace(/\{(\w+)\}/g, (_, k) => (k === 'baby' ? baby : vars[k] ?? ''));
  }

  // 做完一件要紧事时，从按钮那里冒出几颗爱心和蜂蜜。
  // 按钮马上会被重绘掉、所在的弹窗可能马上关掉，所以先记下位置，等这一轮处理完再挂到最上层
  const BURST = ['heart', 'drop', 'heart', 'comb', 'heart', 'drop', 'heart', 'comb', 'heart'];
  function cheer(from) {
    if (!from || app.prefersLessMotion()) return;
    const r = from.getBoundingClientRect();
    if (!r.width && !r.height) return;
    setTimeout(() => {
      const box = document.createElement('div');
      box.className = 'burst';
      box.setAttribute('aria-hidden', 'true');
      box.style.left = `${(r.left + r.width / 2).toFixed(1)}px`;
      box.style.top = `${(r.top + r.height / 2).toFixed(1)}px`;
      box.innerHTML = BURST.map((kind, i) => {
        const angle = ((i - (BURST.length - 1) / 2) * 21 - 90 + (Math.random() * 10 - 5)) * (Math.PI / 180);
        const dist = 54 + Math.random() * 40;
        const style = `--x:${(Math.cos(angle) * dist).toFixed(1)}px;--y:${(Math.sin(angle) * dist).toFixed(1)}px;--r:${Math.round(Math.random() * 70 - 35)}deg;--d:${i * 22}ms`;
        return `<i style="${style}">${A.burst[kind]}</i>`;
      }).join('');
      topLayer().appendChild(box);
      setTimeout(() => box.remove(), 1500);
    }, 0);
  }

  // ---------- 新版本 ----------

  // 从主屏幕图标打开时没有刷新按钮，切回前台多半也只是把后台的旧页面拿出来，不会重新加载。
  // 切回来时把页面用到的文件和服务器上的比一比（缓存里存的就是这次打开用的），变了就提示更新
  const UPDATE_GAP = 60 * 60 * 1000;
  let updateCheckedAt = Date.now();
  async function checkForUpdate(now = Date.now()) {
    if (!ui.updateReady) {
      if (now - updateCheckedAt < UPDATE_GAP || !window.caches || navigator.onLine === false) return false;
      updateCheckedAt = now;
      const files = [location.href.split('#')[0], ...[...document.querySelectorAll('script[src], link[rel="stylesheet"]')].map((el) => el.src || el.href)];
      try {
        const changed = await Promise.all(files.map(async (url) => {
          const old = await window.caches.match(url, { ignoreSearch: true });
          if (!old) return false;
          const res = await window.fetch(url, { cache: 'no-cache' });
          return res.ok && (await res.text()) !== (await old.text());
        }));
        if (!changed.includes(true)) return false;
      } catch (e) {
        return false;
      }
      ui.updateReady = true;
    }
    toast('有新版本了', null, { label: '更新', action: 'reload-app' });
    return true;
  }

  /** 保存；存不进去时提示，但照样排同步，云端能多留一份最新的。返回存上了没有 */
  function persist() {
    const ok = S.save(app.state);
    if (ok) askToKeep();
    else oops('没保存成功：手机存储可能满了，或者浏览器不让存。先到「设置」导出一份备份');
    app.cloudChanged();
    return ok;
  }

  /** 记录换了：之前的撤销不能再点了 */
  function dropUndo() {
    ui.undo = null;
    toastBox.classList.remove('show');
  }

  /** 记录整份换掉了（导入备份、清空了）：撤销不能再点，计时和声音都停下 */
  function resetTransient() {
    dropUndo();
    app.stopPelvic();
    app.stopNoise();
    app.stopReading();
  }

  /**
   * 整份换掉记录都走这里：导入备份、云端拉下来合并的、别的标签页改了的。
   * 撤销都不能再点了；merged（合进来的，还是这家人这份记录）时白噪音、盆底肌计时、朗读接着放，
   * 不然另一台手机记一笔，这台正哄睡的白噪音就停了；换成别的记录或者清空了才停。
   * 要存的（save）存不下就退回原来的那份并返回 false，页面上显示的和存着的始终一样；
   * 这时记录没换，声音和计时也不停（撤销按钮会被「没保存成功」的提示顶掉）
   */
  function replaceState(next, { save = true, merged = false } = {}) {
    const before = app.state;
    app.state = next;
    if (save && !persist()) {
      app.state = before;
      return false;
    }
    if (merged && next) dropUndo();
    else resetTransient();
    return true;
  }

  let keepAsked = false;
  /** 有了记录就请浏览器别自动清理这里的数据；每次打开只问一次，多数浏览器不弹窗，自己决定给不给 */
  function askToKeep() {
    if (keepAsked || !navigator.storage || !navigator.storage.persist) return;
    keepAsked = true;
    navigator.storage.persisted().then((kept) => kept || navigator.storage.persist()).catch(() => {});
  }

  const safeName = (filename) => filename.replace(/[\\/:*?"<>|]+/g, '-');

  /** data 是文字或者字节（Uint8Array，比如 zip 备份） */
  function download(data, filename, type) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName(filename);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /**
   * 手机上弹系统分享面板（存到「文件」、AirDrop、发给自己），电脑和不支持的浏览器直接下载。
   * 返回 'shared' / 'downloaded' / 'cancelled'。分享必须在点击里同步发起，前面不能有 await
   */
  async function saveFile(data, filename, type) {
    const file = isTouch() && typeof File === 'function' ? new File([data], safeName(filename), { type }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return 'shared';
      } catch (e) {
        if (e.name === 'AbortError') return 'cancelled';
      }
    }
    download(data, filename, type);
    return 'downloaded';
  }

  function downloadCalendar(rows, filename) {
    const events = rows.map((r) => Cal.checkupEvent(r.ck, r.status));
    download(Cal.build(events, new Date()), filename, 'text/calendar;charset=utf-8');
  }

  function readProfile(form) {
    const f = new FormData(form);
    const dueDate = String(f.get('dueDate') || '');
    const error = M.dueDateError(dueDate, ui.today);
    if (error) return { error };
    const preRaw = String(f.get('preWeight') || '').trim();
    const preWeight = preRaw ? M.parseKg(preRaw) : null;
    if (preRaw && preWeight == null) return { error: '孕前体重填个数字就好，例如 52.5' };
    const heightRaw = String(f.get('height') || '').trim();
    const height = heightRaw ? M.parseHeight(heightRaw) : null;
    if (heightRaw && height == null) return { error: '身高填厘米数就好，例如 160' };
    const nickname = form.elements.nickname ? String(f.get('nickname') || '').trim().slice(0, 12) : app.state.profile.nickname;
    return { profile: { dueDate, preWeight, height, nickname } };
  }

  function saveWeight(date, raw, inputsToClear) {
    const value = M.parseKg(raw);
    if (value == null) {
      oops(String(raw).trim() ? '体重填个数字就好，例如 56.2' : '先填一下体重');
      return;
    }
    if (!D.isISODate(date) || date > ui.today) {
      oops('日期不能晚于今天');
      return;
    }
    const ref = M.weightSummary(app.state, ui.today).latest;
    if (ref && Math.abs(value - ref.kg) > 10 &&
        !window.confirm(`和上次（${kg(ref.kg)} kg）差了 ${kg(Math.abs(value - ref.kg))} kg，确定没填错吗？`)) {
      return;
    }
    const before = app.state.weights.find((w) => w.date === date) || null;
    M.upsertWeight(app.state, date, value);
    persist();
    ui.clearInputs.push(...inputsToClear);
    render();
    const label = date === ui.today ? '今天' : D.formatDate(date);
    toast(`${label} ${kg(value)} kg ${say('weight')}`, () => {
      if (before) M.upsertWeight(app.state, date, before.kg);
      else M.removeWeight(app.state, date);
    });
  }

  function saveGlucose(f, beforeRender) {
    const previous = M.setGlucose(app.state, f);
    persist();
    beforeRender?.();
    render();
    const value = M.parseGlucose(f.value);
    const slot = C.GLUCOSE_SLOTS.find((s) => s.id === f.slot);
    const level = M.glucoseLevel(value, f.slot, app.state.prefs.glucoseAfter);
    const label = `${f.date === ui.today ? '今天' : D.formatDate(f.date)}${slot.name} ${glText(value)}`;
    toast(`${label} 记好了${GL_TAGS[level] ? `，${GL_TAGS[level]}` : ''}`, () => {
      M.removeGlucose(app.state, f.date, f.slot);
      if (previous) M.setGlucose(app.state, previous);
    });
  }

  function checkNotifications() {
    if (!app.state || notifyPermission() !== 'granted') return;
    // 宝宝出生后不再提醒孕期产检，改成提醒约好的疫苗和体检
    const hour = new Date().getHours();
    const list = app.state.baby ? Bb.pendingNotifications(app.state.baby, BB, ui.today, hour, app.state.notified)
      : M.pendingNotifications(app.state, ui.today, hour);
    if (!list.length) return;
    for (const n of list) {
      try {
        new Notification(n.title, { body: n.body, tag: n.key, icon: 'icons/favicon.svg' });
      } catch (e) {
        // 安卓 Chrome 只允许 Service Worker 发通知，这里静默跳过，页面横幅照常显示
      }
    }
    M.markNotified(app.state, list.map((n) => n.key), ui.today);
    persist();
  }

  Object.assign(app, {
    toast, oops, say, cheer, checkForUpdate, persist, resetTransient, replaceState, saveFile, download, downloadCalendar, readProfile, saveWeight, saveGlucose,
    checkNotifications
  });
})();
