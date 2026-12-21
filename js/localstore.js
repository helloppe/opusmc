'use strict';
// 本地改造：存档位置（不依赖任何服务器）
// - 存档本体仍然在浏览器本地（IndexedDB），这是网页应用能直接读写的地方
// - 「存档位置」让玩家把存档备份到自己选定的文件夹，也可以从那里恢复
// - 需要 Chrome / Edge 的 File System Access API；不支持时只显示说明，不报错

const LocalStore = {
  handle: null,
  name: (() => { try { return localStorage.getItem('mcjs-savedir-name') || ''; } catch (e) { return ''; } })(),
  supported() { return typeof window.showDirectoryPicker === 'function'; },
  async pick() {
    if (!this.supported()) throw new Error('这个浏览器不支持选择文件夹，请改用 Chrome 或 Edge');
    const h = await window.showDirectoryPicker({ mode: 'readwrite' });
    this.handle = h; this.name = h.name;
    try { localStorage.setItem('mcjs-savedir-name', h.name); } catch (e) { }
    return h;
  },
  async perm() {
    if (!this.handle) throw new Error('还没有选择文件夹');
    const st = await this.handle.queryPermission({ mode: 'readwrite' });
    if (st === 'granted') return;
    const r = await this.handle.requestPermission({ mode: 'readwrite' });
    if (r !== 'granted') throw new Error('没有拿到文件夹的写入权限');
  },
  async stats() {
    const worlds = (await DB.listWorlds()) || [];
    let bytes = 0;
    try { const e = await navigator.storage.estimate(); bytes = e.usage || 0; } catch (e) { }
    return { worlds: worlds.length, bytes };
  },
  stamp() { const d = new Date(); return d.toISOString().slice(0, 19).replace(/[:T]/g, '-'); },
  async exportAll() {
    await this.perm();
    const worlds = (await DB.listWorlds()) || [];
    const out = { format: 'opusmc-save', version: 1, at: Date.now(), worlds: [] };
    for (const w of worlds) {
      const meta = DB.plain ? DB.plain(w) : w;
      const rec = { meta, chunks: {} };
      for (const d of ['', '~nether', '~end']) {
        const m = await DB.loadChunks(w.id + d);
        const arr = [];
        for (const [ck, v] of m) arr.push([ck, Array.from(v.b || []), Array.from(v.m || []), v.w && v.w.length ? Array.from(v.w) : null]);
        rec.chunks[d || 'overworld'] = arr;
      }
      out.worlds.push(rec);
    }
    const name = 'OpusMC-存档-' + this.stamp() + '.json';
    const fh = await this.handle.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(new Blob([JSON.stringify(out)], { type: 'application/json' }));
    await w.close();
    return { worlds: worlds.length, name };
  },
  async importLatest() {
    await this.perm();
    const files = [];
    for await (const [n, h] of this.handle.entries()) if (h.kind === 'file' && /^OpusMC-存档-.*\.json$/i.test(n)) files.push(n);
    if (!files.length) throw new Error('这个文件夹里没有 OpusMC 的备份文件');
    files.sort();
    const name = files[files.length - 1];
    const fh = await this.handle.getFileHandle(name);
    const j = JSON.parse(await (await fh.getFile()).text());
    if (!j || j.format !== 'opusmc-save' || !Array.isArray(j.worlds)) throw new Error('这个文件不是有效的存档备份');
    for (const rec of j.worlds) {
      if (!rec || !rec.meta || !rec.meta.id) continue;
      await DB.putWorld(rec.meta);
      for (const d of ['overworld', '~nether', '~end']) {
        const arr = rec.chunks[d] || [];
        const sid = rec.meta.id + (d === 'overworld' ? '' : d);
        for (let i = 0; i < arr.length; i += 64) {
          await DB.putChunks(sid, arr.slice(i, i + 64).map(([ck, b, m, wv]) => {
            const cx = Math.floor(ck / 65536) - 32768, cz = (ck % 65536) - 32768;
            const v = { b: new Uint16Array(b), m: new Uint16Array(m) };
            if (wv && wv.length) v.w = new Uint32Array(wv);
            return [cx, cz, v];
          }));
        }
      }
    }
    return { worlds: j.worlds.length, name };
  },
};

class SaveLocationScreen extends MenuScreen {
  constructor(game, parent) {
    super(game, '存档位置');
    this.parent = parent;
    this.pauses = game.state === 'play';
    this.titleY = 12;
    this.note = '';
    this.s = null;
    this.busy = false;
    LocalStore.stats().then((s) => { this.s = s; if (this.game.ui.screen === this) this.layout(); }).catch(() => { });
  }
  layout() {
    const u = this.game.ui, cx = u.w / 2;
    this.widgets = [
      { x: cx - 150, y: 76, w: 300, h: 20, gold: true, label: () => (this.busy ? '请稍候…' : (LocalStore.handle ? '存档文件夹：' + LocalStore.name : (LocalStore.name ? '上次的文件夹：' + LocalStore.name + '（点此重新选）' : '选择存档文件夹…'))), enabled: !this.busy, onClick: () => this.pick() },
      { x: cx - 150, y: 104, w: 146, h: 20, label: '备份存档到文件夹', enabled: !this.busy, onClick: () => this.doExport() },
      { x: cx + 4, y: 104, w: 146, h: 20, label: '从文件夹恢复', enabled: !this.busy, onClick: () => this.doImport() },
      { x: cx - 100, y: u.h - 27, w: 200, h: 20, label: '完成', onClick: () => this.closeScreen() },
    ];
  }
  say(t, bad) { this.note = t; this.noteColor = bad ? '#FF5555' : '#A0A0A0'; this.layout(); }
  async pick() {
    try { await LocalStore.pick(); this.say('已选择：' + LocalStore.name); }
    catch (e) { this.say(e.message, true); }
  }
  async doExport() {
    if (this.busy) return;
    this.busy = true; this.layout();
    try {
      if (!LocalStore.handle) await LocalStore.pick();
      const r = await LocalStore.exportAll();
      this.say(`已备份 ${r.worlds} 个世界 → ${r.name}`);
    } catch (e) { this.say(e.message, true); }
    this.busy = false; this.layout();
  }
  async doImport() {
    if (this.busy) return;
    this.busy = true; this.layout();
    try {
      if (!LocalStore.handle) await LocalStore.pick();
      const r = await LocalStore.importLatest();
      this.say(`已从 ${r.name} 恢复 ${r.worlds} 个世界`);
      this.s = await LocalStore.stats();
    } catch (e) { this.say(e.message, true); }
    this.busy = false; this.layout();
  }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2;
    Font.center(c, '存档保存在这台电脑的浏览器里，退出游戏也不会丢', cx, 40, '#FFFFFF');
    const s = this.s;
    if (s) Font.center(c, `${s.worlds} 个世界　·　约占 ${(s.bytes / 1048576).toFixed(1)} MB`, cx, 56, '#A0A0A0');
    Font.center(c, '备份会把全部世界写成一个 .json 文件到你选的文件夹；恢复读该文件夹里最新的备份', cx, 128, '#808080');
    Font.center(c, LocalStore.supported() ? '（本机浏览器支持选择文件夹）' : '（这个浏览器不支持选择文件夹：建议用 Chrome 或 Edge 打开）', cx, 142, '#808080');
    if (this.note) Font.center(c, fitText(this.note, ui.w - 16), cx, 164, this.noteColor || '#A0A0A0');
  }
  onEsc() { this.closeScreen(); }
  closeScreen() { this.game.saveSettings(); this.game.ui.open(this.parent); }
}
