(function () {
  'use strict';
  // 弹窗和底部面板
  const { dates: D, content: C, model: M, journal: J, art: A, i18n: { t }, app } = globalThis.Baby;
  const {
    settingsDialog, checkupDialog, medDialog, sheetDialog, DIALOGS, esc, atRisk, ui, glText, usText, profileFields,
    checkupMarker, birthMarker, birthEventDate, moodPicker, moodEntry, moodDayAge, MOOD_STAGES
  } = app;

  // 弹窗打开时往历史里压一条，手机上按返回键（或侧滑返回）就是关弹窗，而不是退出页面
  let backPending = false;
  // 关完弹窗要去的页面：等退回去以后再跳，不然会被关弹窗时的 history.back() 顶掉
  let afterBack = '';

  function showDialog(dialog) {
    // 读屏时报面板里的标题（例如「血糖 · 10月12日」），没有标题才用 index.html 里写的名字
    const title = dialog.querySelector('h2');
    if (title) {
      title.id = title.id || `${dialog.id}-title`;
      dialog.setAttribute('aria-labelledby', title.id);
      if (!dialog.querySelector('[autofocus]')) {
        title.tabIndex = -1;
        title.setAttribute('autofocus', '');
      }
    } else {
      dialog.removeAttribute('aria-labelledby');
    }
    if (!dialog.open) dialog.showModal();
    if (title?.hasAttribute('autofocus') && !dialog.contains(document.activeElement)) {
      title.focus({ preventScroll: true });
    }
    if (history.state && history.state.sheet) return;
    try {
      history.pushState({ sheet: true }, '');
    } catch (e) {
      // 个别浏览器在 file:// 下不让改历史，关弹窗照样能用按钮
    }
  }

  function onDialogClose() {
    // 自己关的和 close 事件（按 Esc 时）都会走到这里，只退一步
    if (backPending || DIALOGS.some((d) => d.open) || !(history.state && history.state.sheet)) return;
    backPending = true;
    history.back();
  }

  /** 关弹窗；go 是关完要去的页面（例如 '#/'） */
  function closeDialog(dialog, go = '') {
    if (!dialog) return;
    if (dialog.open) dialog.close();
    onDialogClose();
    if (!go) return;
    if (backPending) afterBack = go;
    else if (location.hash !== go) location.hash = go;
  }

  window.addEventListener('popstate', () => {
    if (backPending) {
      // 自己关弹窗触发的返回；这期间又打开了别的弹窗的话，把历史补回去
      backPending = false;
      if (DIALOGS.some((d) => d.open)) showDialog(DIALOGS.find((d) => d.open));
      const go = afterBack;
      afterBack = '';
      if (go && location.hash !== go) location.hash = go;
      return;
    }
    DIALOGS.forEach((d) => { if (d.open) d.close(); });
  });

  function dialogHead(title, sub = '') {
    return `
      <header class="dialog-head">
        <div>
          <h2>${title}</h2>
          ${sub ? `<p class="dialog-sub">${sub}</p>` : ''}
        </div>
        <button type="button" class="icon-btn" data-action="close-dialog" aria-label="关闭">${A.icon.x}</button>
      </header>`;
  }

  function openGlucoseSheet(date, slot) {
    const s = C.GLUCOSE_SLOTS.find((x) => x.id === slot);
    if (!s || !D.isISODate(date)) return;
    const entry = app.state.glucose.find((g) => g.date === date && g.slot === slot);
    const target = M.glucoseTarget(slot, app.state.prefs.glucoseAfter);
    sheetDialog.innerHTML = `
      <form class="dialog-body" data-form="glucose-cell" data-date="${date}" data-slot="${slot}" novalidate>
        ${dialogHead(`${s.name}血糖`, D.formatDate(date, { weekday: true, relativeTo: ui.today }))}
        <label class="field">
          <span>血糖 <small>mmol/L · 目标 &lt;${target}</small></span>
          <input id="sheet-gl" name="value" inputmode="decimal" autocomplete="off" placeholder="5.2" value="${entry ? glText(entry.value) : ''}">
        </label>
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          ${entry ? `<button type="button" class="btn btn-quiet" data-action="delete-glucose" data-date="${date}" data-slot="${slot}">删除</button>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
          <button class="btn">保存</button>
        </div>
      </form>`;
    showDialog(sheetDialog);
    if (!matchMedia('(pointer: coarse)').matches) document.getElementById('sheet-gl').focus();
  }

  function openUltrasoundSheet(id) {
    const r = id ? app.state.ultrasounds.find((u) => u.id === id) : null;
    if (id && !r) return;
    const fields = C.US_FIELDS.map((f) => {
      const v = r ? r.values[f.id] : null;
      return `
        <label class="field">
          <span>${f.name} <small>${f.abbr} · ${f.unit}</small></span>
          <input name="v-${f.id}" inputmode="${f.step >= 1 ? 'numeric' : 'decimal'}" autocomplete="off" value="${v != null ? usText(v) : ''}">
        </label>`;
    }).join('');
    const placenta = r ? M.splitPlacenta(r) : { placenta: '', placentaGrade: '' };
    const grades = [['', '没写'], ...C.PLACENTA_GRADES.map((g) => [g, g])].map(([g, name]) => `
      <label><input type="radio" name="placentaGrade" value="${g}"${placenta.placentaGrade === g ? ' checked' : ''}><span>${name}</span></label>`).join('');
    sheetDialog.innerHTML = `
      <form class="dialog-body" data-form="ultrasound" data-id="${r ? esc(r.id) : ''}" novalidate>
        ${dialogHead(r ? '编辑 B 超' : '记一次 B 超', '照着 B 超单填，没有的空着就行')}
        <details class="us-paste"${r ? '' : ' open'}>
          <summary>${A.icon.scan}粘贴 B 超单上的文字，自动填好</summary>
          <ol class="us-paste-steps">
            <li>在相册里打开 B 超单照片，长按上面的字</li>
            <li>点「全选」，再点「拷贝」</li>
            <li>回到这里，粘贴到下面的框里</li>
          </ol>
          <textarea id="us-paste" rows="3" placeholder="长按这里，选「粘贴」" aria-label="B 超单上的文字"></textarea>
          <p class="us-paste-result" id="us-paste-result" aria-live="polite"></p>
        </details>
        <label class="field">
          <span>检查日期</span>
          <input type="date" name="date" max="${ui.today}" value="${r ? r.date : ui.today}">
        </label>
        <div class="us-fields">${fields}</div>
        <div class="field-row">
          <label class="field">
            <span>胎盘方位 <small>可选</small></span>
            <input name="placenta" maxlength="40" autocomplete="off" placeholder="例如 后壁" value="${esc(placenta.placenta)}">
          </label>
          <label class="field">
            <span>胎盘厚度 <small>mm</small></span>
            <input name="placentaMm" inputmode="decimal" autocomplete="off" value="${r && r.placentaMm != null ? usText(r.placentaMm) : ''}">
          </label>
        </div>
        <div class="field">
          <span>胎盘成熟度 <small>级</small></span>
          <div class="seg" role="radiogroup" aria-label="胎盘成熟度" data-name="placentaGrade">${grades}</div>
        </div>
        <label class="field">
          <span>备注 <small>可选</small></span>
          <textarea name="note" rows="2" maxlength="200" placeholder="例如 头位、脐带绕颈一周">${esc(r ? r.note : '')}</textarea>
        </label>
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          ${r ? `<button type="button" class="btn btn-quiet" data-action="delete-us" data-id="${esc(r.id)}">删除这次</button>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
          <button class="btn">保存</button>
        </div>
      </form>`;
    showDialog(sheetDialog);
  }

  /** 点月历上的一天：那天记的都列出来，下面接着记一条（以前的日子就是补记） */
  function openMoodDaySheet(date, selected = '') {
    if (!D.isISODate(date)) return;
    const titles = M.scheduleRows(app.state, ui.today).filter(({ status }) => status.date === date).map(({ ck }) => esc(ck.title));
    const appointments = titles.length ? `<p class="mood-checkups">${checkupMarker}<span>今日产检：${titles.join('、')}</span></p>` : '';
    const entries = J.onDay(app.state.journal, date);
    const b = app.state.baby;
    const birthText = b?.birthDate ? `今天${esc(b.name || app.state.profile.nickname || '宝宝')}出生啦！` : '今天是预产期';
    const birth = date === birthEventDate(app.state) ? `<p class="mood-birth">${birthMarker}<span>${birthText}</span></p>` : '';
    const stage = MOOD_STAGES[J.stageOn(date, app.state.profile.dueDate, b ? b.birthDate : null)];
    const isToday = date === ui.today;
    const sub = `${stage} · ${moodDayAge(date)}${entries.length ? ` · 记了 ${entries.length} 条` : ''}`;
    const dateTitle = D.formatDate(date, { weekday: true, relativeTo: ui.today });
    const head = dialogHead(dateTitle + (isToday ? '<span class="mood-today-label">今天</span>' : ''), sub);
    if (date > ui.today) {
      if (!birth && !titles.length) return;
      sheetDialog.innerHTML = `<div class="dialog-body mood-day-sheet">${head}${birth}${appointments}</div>`;
      showDialog(sheetDialog);
      return;
    }
    sheetDialog.innerHTML = `
      <form class="dialog-body mood-day-sheet" data-form="journal-day" novalidate>
        ${head}
        ${birth}
        ${appointments}
        ${entries.length
          ? `<ul class="mood-entries">${entries.map(moodEntry).join('')}</ul>`
          : `<p class="mood-day-none"><span class="mood-day-bee">${A.bee}</span>${isToday ? '今天还没记，说说今天怎么样？' : '这天还没记，想起来了就补一条吧'}</p>`}
        <p class="mood-day-add">${entries.length ? '再记一条' : isToday ? '记一条' : '补记一条'}</p>
        ${moodPicker(selected)}
        <input type="hidden" name="date" value="${date}">
        <textarea name="text" rows="3" maxlength="${J.TEXT_MAX}" placeholder="想说点什么？写给自己，也可以写给宝宝（不写也行）" aria-label="想说的话"></textarea>
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">关上</button>
          <button class="btn">记下来</button>
        </div>
      </form>`;
    showDialog(sheetDialog);
    if (selected) sheetDialog.querySelector('textarea').focus();
  }

  function openJournalSheet(id) {
    const e = app.state.journal.find((x) => x.id === id);
    if (!e) return;
    sheetDialog.innerHTML = `
      <form class="dialog-body" data-form="journal-edit" data-id="${esc(e.id)}" novalidate>
        ${dialogHead('改一改这条心情', `${D.formatDate(e.date, { weekday: true, relativeTo: ui.today })}${e.time ? ` ${e.time}` : ''}`)}
        ${moodPicker(e.mood)}
        <label class="field">
          <span>想说的话 <small>可以不写</small></span>
          <textarea name="text" rows="5" maxlength="${J.TEXT_MAX}">${esc(e.text)}</textarea>
        </label>
        <label class="field">
          <span>日期</span>
          <input type="date" name="date" max="${ui.today}" value="${e.date}">
        </label>
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          <button type="button" class="btn btn-quiet" data-action="delete-journal" data-id="${esc(e.id)}">删除</button>
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
          <button class="btn">保存</button>
        </div>
      </form>`;
    showDialog(sheetDialog);
  }

  /** 合并之前先看一眼：每样加几条、改几条、跟着对方删几条，还有要说一声的 */
  function openMergeSheet(result, when) {
    const rows = result.stats.filter((s) => s.added || s.updated || s.dropped).map((s) => {
      const what = ['added', 'updated', 'dropped'].filter((k) => s[k]).map((k) => t(`merge.${k}.${s.unit}`, { n: s[k] })).join('，');
      return `<li><span>${t(`merge.what.${s.tag}`)}</span><b>${what}</b></li>`;
    }).join('');
    const nothing = !result.added && !result.updated && !result.dropped;
    sheetDialog.innerHTML = `
      <div class="dialog-body merge-sheet">
        ${dialogHead('合并家人的记录', when ? `对方 ${when} 导出的` : '')}
        ${nothing ? '<p class="merge-same">没有要加的，两边的记录已经一样了。</p>' : `<ul class="merge-list">${rows}</ul>`}
        ${result.kept ? `<p class="hint">另有 ${result.kept} 条两边不一样，这台改得更晚或者分不出先后，留的是这台手机上的。</p>` : ''}
        ${result.notes.map((n) => `<p class="merge-note">${A.icon.alert}<span>${t(n)}</span></p>`).join('')}
        ${nothing ? '' : '<p class="hint">两边都改过的同一条，用后改的那次；对方删掉的，这台也删掉。合完马上可以撤销。</p>'}
        <div class="dialog-actions">
          <span class="spacer"></span>
          ${nothing ? '<button type="button" class="btn" data-action="close-dialog">好的</button>' : `
            <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
            <button type="button" class="btn" data-action="merge-apply">合并</button>`}
        </div>
      </div>`;
    showDialog(sheetDialog);
  }

  // 成熟度是一组单选，和文字格子一样填、一样还原
  const valueOf = (el) => (el.matches('.seg') ? (el.querySelector('input:checked') || { value: '' }).value : el.value);
  const setValue = (el, v) => {
    if (el.matches('.seg')) el.querySelectorAll('input').forEach((radio) => { radio.checked = radio.value === v; });
    else el.value = v;
  };

  /**
   * 把粘贴进来的 B 超单文字认一遍，认出来的填进表单并标黄，等人核对。
   * 自己改过的格子不动；粘贴的内容变了（换了张单子、删了几行），上次自动填、没人改过的格子先还原
   */
  function fillFromReport(textarea) {
    const form = textarea.form;
    const result = form.querySelector('#us-paste-result');
    if (!textarea.value.trim()) {
      result.textContent = '';
      return;
    }
    const found = M.parseUltrasoundText(textarea.value, ui.today);
    const wanted = C.US_FIELDS
      .filter((f) => found.values[f.id] != null)
      .map((f) => [form.elements[`v-${f.id}`], usText(found.values[f.id]), f.name]);
    if (found.date) wanted.push([form.elements.date, found.date, '检查日期']);
    if (found.placenta) wanted.push([form.elements.placenta, found.placenta, '胎盘方位']);
    if (found.placentaMm != null) wanted.push([form.elements.placentaMm, usText(found.placentaMm), '胎盘厚度']);
    if (found.placentaGrade) wanted.push([form.querySelector('.seg[data-name="placentaGrade"]'), found.placentaGrade, '胎盘成熟度']);
    // 认不出时什么都不动，免得粘错一段文字就把填好的冲掉
    if (!wanted.length) {
      result.className = 'us-paste-result is-empty';
      result.textContent = '没认出数值。可以只拷贝写着测量结果的那几行再试，或者直接在下面填。';
      return;
    }
    form.querySelectorAll('.is-filled').forEach((el) => {
      setValue(el, el.dataset.before);
      el.classList.remove('is-filled');
    });
    const note = form.elements.note;
    if (found.note && !note.value.trim()) wanted.push([note, found.note, '']);
    const filled = [];
    const kept = [];
    for (const [input, value, name] of wanted) {
      if (input.dataset.manual) {
        if (name) kept.push(name);
        continue;
      }
      if (!('before' in input.dataset)) input.dataset.before = valueOf(input);
      setValue(input, value);
      input.classList.add('is-filled');
      if (name) filled.push(name);
    }
    result.className = 'us-paste-result is-ok';
    result.textContent = [
      filled.length ? `认出了 ${filled.join('、')}，已经填好并标黄。` : '',
      kept.length ? `${kept.join('、')}你改过，没动。` : '',
      '照片上的字偶尔会认错，对着单子核对一下再保存。',
    ].join('');
  }

  /** GitHub Pages 发布时每个文件的修改时间都是发布时间，页面的修改时间就是这一版什么时候发的 */
  function versionText() {
    const at = new Date(document.lastModified);
    if (Number.isNaN(at.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `当前版本：${at.getMonth() + 1}月${at.getDate()}日 ${pad(at.getHours())}:${pad(at.getMinutes())} 发布。`;
  }

  function viewBabySettings() {
    const b = app.state.baby;
    const B = globalThis.Baby.baby;
    return `
      <section class="settings-data">
        <h3>宝宝</h3>
        <p class="hint">${b
          ? `${esc(b.name || '宝宝')} · ${(B.SEXES.find((x) => x.id === b.sex) || B.SEXES[1]).name} · ${D.formatDate(b.birthDate, { year: true })}出生，${B.ageText(B.ageOf(b.birthDate, ui.today))}。`
          : '宝宝出生后记下来，就能开始记喂奶、睡觉、换尿布；底部的「产检」会换成「宝宝」，产检记录收进「记录」里。'}</p>
        <div class="btn-row">
          <button type="button" class="btn ${b ? 'btn-ghost ' : ''}btn-sm" data-action="baby-birth-open">${b ? '改宝宝信息' : '宝宝出生了'}</button>
        </div>
      </section>`;
  }

  function openSettings() {
    settingsDialog.innerHTML = `
      <form class="dialog-body" data-form="settings" novalidate>
        <header class="dialog-head">
          <h2>设置</h2>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="关闭">${A.icon.x}</button>
        </header>
        ${profileFields(app.state.profile)}
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
          <button class="btn">保存</button>
        </div>
        ${viewBabySettings()}
        ${app.viewCloudSettings()}
        <section class="settings-data">
          <h3>数据</h3>
          <p class="hint">${app.cloudOn() ? '记录存在这台设备的浏览器里，云端也有一份。想自己再留一份，可以导出备份文件。' : '记录只存在这台设备的这个浏览器里。换浏览器、清理浏览器数据之前，先导出一份备份。'}</p>
          <p class="hint backup-state">${app.state.prefs.lastBackup ? `上次备份：${D.formatDate(app.state.prefs.lastBackup)}。` : '还没备份过。'}</p>
          <p class="hint storage-state" hidden></p>
          <div class="btn-row">
            <button type="button" class="btn btn-ghost btn-sm" data-action="export-backup">${A.icon.download}导出备份</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="import-backup">导入备份</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="reset-checkups">恢复默认产检日程</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="reset-bag">恢复默认待产包</button>
            <button type="button" class="btn btn-quiet btn-sm" data-action="clear-all">清空全部数据</button>
          </div>
        </section>
        <section class="settings-data settings-family">
          <h3>两台手机一起记</h3>
          <p class="hint">爸爸妈妈各用各的手机记也行：一台点「发给家人」，用微信把文件发过去；另一台点「合并家人的记录」，选这个文件。两边的记录合在一起，谁记的都不会丢。合完再发回去一份，两台就一样了。</p>
          <p class="hint">苹果手机在微信里收到文件后，先点右上角「…」选「用其他应用打开」，存到「文件」里，再回来选它。</p>
          <p class="hint family-state" hidden></p>
          <div class="btn-row">
            <button type="button" class="btn btn-ghost btn-sm" data-action="share-family">${A.icon.share}发给家人</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="merge-family">${A.icon.merge}合并家人的记录</button>
          </div>
        </section>
        <section class="settings-data settings-update">
          <h3>版本</h3>
          <p class="hint">${versionText()}${ui.updateReady ? '有新版本了，刷新一下就能用上。' : '从主屏幕图标打开时没有刷新按钮，想马上用上新版本，点这里刷新。'}</p>
          <div class="btn-row">
            <button type="button" class="btn ${ui.updateReady ? '' : 'btn-ghost '}btn-sm" data-action="reload-app">刷新页面</button>
          </div>
        </section>
      </form>`;
    showDialog(settingsDialog);
    showStorageState();
  }

  /** 设置里说明浏览器会不会自动清理这里的数据；要异步问浏览器，所以打开后再填 */
  function showStorageState() {
    const el = settingsDialog.querySelector('.storage-state');
    const say = (text) => {
      el.textContent = text;
      el.hidden = false;
    };
    const risky = () => atRisk() && say('在浏览器里打开时，长时间不用记录可能被清掉，建议加到主屏幕，从图标打开。');
    if (!navigator.storage || !navigator.storage.persisted) return risky();
    navigator.storage.persisted()
      .then((kept) => (kept ? say('浏览器已经答应长期保存这里的记录，不会自动清理。') : risky()))
      .catch(risky);
  }

  function openCheckupDialog(id) {
    const ck = id ? app.state.checkups.find((c) => c.id === id) : null;
    if (id && !ck) return;
    const due = app.state.profile.dueDate;
    const templated = ck && ck.target != null;
    let hint = '';
    if (templated) {
      const suggested = D.dateAtGestation(due, ck.target);
      const range = ck.start != null && ck.end != null
        ? `建议在 ${D.formatWindow(ck.start, ck.end)}（${D.formatDate(D.dateAtGestation(due, ck.start))} – ${D.formatDate(D.dateAtGestation(due, ck.end))}）做，`
        : '';
      hint = `${range}默认按 ${D.formatDate(suggested, { weekday: true })} 提醒。约好了就填医院给的日期。`;
    }
    checkupDialog.innerHTML = `
      <form class="dialog-body" data-form="checkup" data-id="${ck ? esc(ck.id) : ''}" novalidate>
        <header class="dialog-head">
          <h2>${ck ? '编辑产检' : '添加产检'}</h2>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="关闭">${A.icon.x}</button>
        </header>
        <label class="field">
          <span>名称</span>
          <input name="title" maxlength="30" autocomplete="off" placeholder="例如 复查血常规" value="${esc(ck ? ck.title : '')}">
        </label>
        <div class="field-row">
          <label class="field">
            <span>日期${templated ? ' <small>留空就用建议日期</small>' : ''}</span>
            <input type="date" name="date" value="${ck && ck.date ? ck.date : ''}">
          </label>
          <label class="field">
            <span>时间 <small>可选</small></span>
            <input type="time" name="time" value="${ck ? ck.time : ''}">
          </label>
        </div>
        ${hint ? `<p class="hint">${hint}</p>` : ''}
        <label class="field">
          <span>检查项目 <small>一行一项</small></span>
          <textarea name="items" rows="3" placeholder="例如 血常规">${esc(ck ? ck.items.join('\n') : '')}</textarea>
        </label>
        <label class="field">
          <span>提前准备 <small>会出现在提醒里</small></span>
          <textarea name="prep" rows="2" placeholder="例如 空腹、带上次的报告">${esc(ck ? ck.prep : '')}</textarea>
        </label>
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          ${ck ? `<button type="button" class="btn btn-quiet" data-action="delete-checkup" data-id="${esc(ck.id)}">删除这项</button>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
          <button class="btn">保存</button>
        </div>
      </form>`;
    showDialog(checkupDialog);
  }

  function openMedDialog(id) {
    const med = id ? app.state.meds.find((m) => m.id === id) : null;
    if (id && !med) return;
    const kind = med ? med.kind : 'supplement';
    const suggest = C.MED_SUGGESTIONS.map((n) => `<button type="button" class="chip" data-action="med-suggest" data-name="${esc(n)}">${esc(n)}</button>`).join('');
    medDialog.innerHTML = `
      <form class="dialog-body" data-form="med" data-id="${med ? esc(med.id) : ''}" novalidate>
        <header class="dialog-head">
          <h2>${med ? '编辑记录' : '记一样药或补剂'}</h2>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="关闭">${A.icon.x}</button>
        </header>
        <label class="field">
          <span>名称</span>
          <input name="name" maxlength="${M.MED_NAME_MAX}" autocomplete="off" placeholder="例如 叶酸" value="${esc(med ? med.name : '')}"${med ? '' : ' autofocus'}>
        </label>
        ${med ? '' : `<div class="suggest"><span>常用</span>${suggest}</div>`}
        <div class="field">
          <span>类型</span>
          <div class="seg">
            <label><input type="radio" name="kind" value="supplement"${kind === 'supplement' ? ' checked' : ''}><span>补剂</span></label>
            <label><input type="radio" name="kind" value="medicine"${kind === 'medicine' ? ' checked' : ''}><span>药物</span></label>
          </div>
        </div>
        <label class="field">
          <span>用量 <small>可选</small></span>
          <input name="dose" maxlength="40" autocomplete="off" placeholder="例如 每天 1 片" value="${esc(med ? med.dose : '')}">
        </label>
        <div class="field-row">
          <label class="field">
            <span>开始日期</span>
            <input type="date" name="start" max="${ui.today}" value="${med ? med.start : ui.today}">
          </label>
          <label class="field">
            <span>结束日期 <small>还在吃就留空</small></span>
            <input type="date" name="end" value="${med && med.end ? med.end : ''}">
          </label>
        </div>
        <label class="field">
          <span>备注 <small>可选</small></span>
          <textarea name="note" rows="2" maxlength="120" placeholder="例如 医生开的；感冒吃了 3 天">${esc(med ? med.note : '')}</textarea>
        </label>
        <p class="form-error" hidden></p>
        <div class="dialog-actions">
          ${med ? `<button type="button" class="btn btn-quiet" data-action="delete-med" data-id="${esc(med.id)}">删除这条</button>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-action="close-dialog">取消</button>
          <button class="btn">保存</button>
        </div>
      </form>`;
    showDialog(medDialog);
  }

  const submitButton = (form) => form.querySelector('button:not([type="button"])');

  // 出错时读屏会念出来；只有一个输入框的表单（记体重、血糖、体温……）把它标成填错了，光标放回去。
  // message 是一句话，或者核心逻辑返回的 msg()
  function formError(form, message) {
    const el = form.querySelector('.form-error');
    if (!el) return;
    el.setAttribute('role', 'alert');
    el.id = el.id || `${form.dataset.form || 'form'}-error`;
    el.textContent = t(message);
    el.hidden = !message;
    const fields = [...form.querySelectorAll('input:not([type=hidden]):not([type=radio]):not([type=checkbox]), textarea')]
      .filter((f) => f.getClientRects().length);
    for (const f of fields) {
      f.removeAttribute('aria-invalid');
      if (f.getAttribute('aria-describedby') === el.id) f.removeAttribute('aria-describedby');
    }
    if (!message || fields.length !== 1) return;
    fields[0].setAttribute('aria-invalid', 'true');
    if (!fields[0].hasAttribute('aria-describedby')) fields[0].setAttribute('aria-describedby', el.id);
    fields[0].focus({ preventScroll: true });
  }

  Object.assign(app, {
    showDialog, dialogHead, onDialogClose, closeDialog, openGlucoseSheet, openUltrasoundSheet, openJournalSheet, openMoodDaySheet, fillFromReport, openSettings,
    openCheckupDialog, openMedDialog, openMergeSheet, formError, submitButton
  });
})();
