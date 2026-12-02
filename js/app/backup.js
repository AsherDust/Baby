(function () {
  'use strict';
  // 设置里管数据的按钮：导出、导入备份（zip，文件和云端的一样，只是不加密，见 core/sync.js），备份提醒，
  // 恢复默认的产检和待产包，清空全部数据
  const { model: M, storage: S, sync: Sy, app } = globalThis.Baby;
  const {
    settingsDialog, ui, render, closeDialog, formError, toast, oops, say, cheer, persist, saveFile,
  } = app;

  /** 选一个备份文件，读出字节交给 then。旧版的 .json 也让选，选了告诉她新版不认 */
  function pickBackup(then) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip,.json,application/json';
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (file) then(new Uint8Array(await file.arrayBuffer()));
    });
    input.click();
  }

  // 宝宝的日常记录这次没读全：备份会缺月份，导入的也存不全，先别做
  function notNow() {
    if (!S.isBroken()) return false;
    oops('宝宝的日常记录这次没读出来，先关掉蜜罐再打开');
    return true;
  }

  const backupActions = {
    async 'export-backup'(el) {
      if (notNow()) return;
      const backedUp = { ...app.state, prefs: { ...app.state.prefs, lastBackup: ui.today, backupNudged: null } };
      // 手机上的分享面板要在点击里马上弹，打包是同步做完的，前面不能等
      const how = await saveFile(Sy.packBackup(backedUp, new Date()), `蜜罐备份-${ui.today}.zip`, 'application/zip');
      if (how === 'cancelled') return;
      cheer(el);
      M.markBackedUp(app.state, ui.today);
      persist();
      render();
      const message = how === 'shared' ? say('backup') : '备份已经下载好了，放在安全的地方。';
      if (!settingsDialog.open) return toast(message);
      formError(settingsDialog.querySelector('form'), '');
      settingsDialog.querySelector('.backup-state').textContent = message;
    },

    'import-backup'() {
      if (notNow()) return;
      const form = settingsDialog.open ? settingsDialog.querySelector('form') : document.querySelector('form[data-form="onboard"]');
      // 开着云同步时导入，备份会直接盖到云端，删过的标记也跟着没了；导入是给不用云同步的时候用的
      if (app.cloudOn()) {
        const message = '开着云同步时不能导入备份，记录会从云端同步过来。要导入的话，先断开云同步';
        if (form) formError(form, message);
        else oops(message);
        return;
      }
      pickBackup((data) => {
        try {
          const next = Sy.readBackup(data);
          if (app.state && !window.confirm('导入会覆盖现在的全部记录，确定吗？')) return;
          // 存不下时 persist 已经提示过了，记录退回导入之前的
          if (!app.replaceState(next)) return;
          if (settingsDialog.open) closeDialog(settingsDialog);
          render();
          toast('备份导入好了');
        } catch (e) {
          if (form) formError(form, e.message);
          else oops(e.message);
        }
      });
    },

    'snooze-backup'() {
      M.snoozeBackup(app.state, ui.today);
      persist();
      render();
      toast('好，过一个星期再提醒你');
    },

    'reset-checkups'() {
      if (!window.confirm('恢复默认产检日程会清掉你改过的日期和完成状态（自己添加的会保留），确定吗？')) return;
      const before = app.state.checkups;
      M.resetCheckups(app.state);
      persist();
      closeDialog(settingsDialog);
      render();
      toast('产检日程恢复成默认了', () => { app.state.checkups = before; });
    },

    'reset-bag'() {
      if (!window.confirm('恢复默认待产包会清掉默认物品的勾选、找回删掉的（自己添加的不受影响），确定吗？')) return;
      const before = app.state.bag;
      M.resetBag(app.state);
      persist();
      closeDialog(settingsDialog);
      render();
      toast('待产包恢复成默认清单了', () => { app.state.bag = before; });
    },

    'clear-all'() {
      const cloud = app.cloudOn() ? '这台手机的云同步也会断开，云端的数据不会删。' : '';
      if (!window.confirm(`确定清空全部数据吗？清空后找不回来，建议先导出备份。${cloud}`)) return;
      app.cloudOff();
      app.resetTransient();
      S.clear();
      app.state = null;
      ui.bagAdding = null;
      closeDialog(settingsDialog);
      render();
    },
  };

  Object.assign(app, { backupActions });
})();
