'use strict';
// 本地改造：主界面背景 = Mojang 官方各版本自带的那张标题全景图（panorama_0 ~ panorama_5）
//
// 这些图就在 Mojang 的资源服务器上：版本清单 → 该版本的资源索引 → 6 张 png 的哈希 →
// https://resources.download.minecraft.net/<哈希前两位>/<哈希>。本机 bg/<版本>/ 里预先放好的
// 直接从本地读（快、干净）；本机没有的版本，点了之后现场从官方服务器取。
//
// 说明：1.14 及以后的版本，官方资源里才有这张全景图；1.13 及更早的版本没有（资源索引里查不到），
// 所以老版本点开只会提示一句，不会假装有。

const TitleBg = {
  KEY: 'mcjs-titlebg',
  REMOTE: 'mcjs-titlebg-versions',
  local: [],      // 本机 bg/ 里已经有的版本
  remote: [],     // 联网从 Mojang 拿到的正式版
  strip: null,    // 拼好的一张环带图（4 面并排）
  ver: '',        // strip 对应的版本
  busy: false,
  fail: '',
  rand: '',       // 随机模式下这一次抽到的版本（同一次进标题不变）
  t0: 0,
  outOfRange: '1.0',    // 实测 1.0 起的 client.jar 里都有六张全景图（title/bg/panoramaN.png），再往下没有可比对的版本号
  useGL: true,    // 用六个四边形拼成真正的立方体，站在里面往外看
  glReady: false,
  glBad: false,

  // ---- 版本号比较（1.21.4 > 1.20.4 > 1.20 > 1.19.2）----
  cmp(a, b) {
    const pa = String(a).split(/[.\-]/).map((x) => parseInt(x, 10) || 0);
    const pb = String(b).split(/[.\-]/).map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  },
  ge13(id) { return this.cmp(id, this.outOfRange) >= 0; },

  // ---- 启动时读本机已有的版本 ----
  load() {
    try {
      const j = JSON.parse(localStorage.getItem(this.REMOTE) || '[]');
      if (Array.isArray(j)) this.remote = j.filter((x) => typeof x === 'string');
    } catch (e) { this.remote = []; }
    fetch('bg/index.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && typeof j === 'object') this.local = Object.keys(j).filter((k) => /^[0-9]/.test(k) && j[k]);
      })
      .catch(() => { /* 没有预下载目录也不影响 */ });

  },
  saveRemote() { try { localStorage.setItem(this.REMOTE, JSON.stringify(this.remote.slice(0, 240))); } catch (e) { } },

  // 联网从 Mojang 拿正式版列表（失败就保持原样，离线照样玩）
  async checkNew() {
    const urls = ['https://launchermeta.mojang.com/mc/game/version_manifest_v2.json', 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'];
    let j = null;
    for (const u of urls) {
      try {
        const r = await fetch(u, { cache: 'no-store' });
        if (!r.ok) continue;
        j = await r.json();
        if (j && Array.isArray(j.versions)) break;
        j = null;
      } catch (e) { }
    }
    if (!j) throw new Error('连不上 Mojang，先用本机已有的版本');
    const rel = j.versions.filter((v) => v && v.type === 'release' && typeof v.id === 'string').map((v) => v.id);
    const before = this.remote.length;
    this.remote = rel;
    this.saveRemote();
    return { total: rel.length, added: Math.max(0, rel.length - before), latest: rel[0] || '' };
  },

  // 界面上的可选项：随机 + 全部版本（本机的排前面）
  versions() {
    const out = [{ id: 'random', name: '随机（每次进都换一个）', local: true, old: false }];
    const remote = this.remote.length ? this.remote : this.local;
    const seen = new Set();
    for (const id of remote) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: 'Minecraft ' + id, local: this.local.includes(id), old: !this.ge13(id) });
    }
    for (const id of this.local) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: 'Minecraft ' + id, local: true, old: !this.ge13(id) });
    }
    return out;
  },

  current() {
    const v = (typeof game !== 'undefined' && game.settings && game.settings.titleBg) || 'random';
    return v;
  },
  set(id) {
    if (typeof game !== 'undefined' && game.settings) {
      game.settings.titleBg = id;
      game.saveSettings();
    }
    this.rand = '';
  },

  // 这一次到底用哪一版
  resolve() {
    const cur = this.current();
    if (cur !== 'random') { this.rand = ''; return cur; }
    if (this.rand) return this.rand;
    const pool = this.local.filter((v) => this.ge13(v));
    const all = pool.length ? pool : this.remote.filter((v) => this.ge13(v));
    if (!all.length) return '';
    this.rand = all[(Math.random() * all.length) | 0];
    return this.rand;
  },

  img(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('取不到 ' + src));
      im.src = src;
    });
  },

  // 本机预下载的图（同源，六张：0-3 是四个侧面，4 上，5 下）
  loadLocal(ver) {
    return Promise.all([0, 1, 2, 3, 4, 5].map((i) => this.img('bg/' + ver + '/panorama_' + i + '.png')));
  },

  // ---- 从官方 client.jar 里现场取图：旧版本的贴图只在 jar 里，资源库里没有。----
  // jar 整个只在内存里过一遍，解出六张就扔；硬盘和 localStorage 什么都不留。
  async loadJar(ver) {
    const hit = this._jarCache && this._jarCache[ver];
    if (hit) return Promise.all(hit.map((u) => this.img(u)));
    if (typeof DecompressionStream === 'undefined') throw new Error('这个浏览器解不了 jar');
    let j = this._mani;
    if (!j) {
      for (const u of ['https://launchermeta.mojang.com/mc/game/version_manifest_v2.json', 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json']) {
        try {
          const r = await fetch(u, { cache: 'no-store' });
          if (!r.ok) continue;
          const k = await r.json();
          if (k && Array.isArray(k.versions)) { j = this._mani = k; break; }
        } catch (e) { }
      }
    }
    if (!j) throw new Error('连不上 Mojang');
    const v = (j.versions || []).find((x) => x.id === ver);
    if (!v) throw new Error('Mojang 上没有 ' + ver + ' 这个版本');
    const meta = await (await fetch(v.url, { cache: 'force-cache' })).json();
    const url = meta && meta.downloads && meta.downloads.client && meta.downloads.client.url;
    if (!url) throw new Error(ver + ' 没有客户端包');
    const buf = await (await fetch(url, { cache: 'force-cache' })).arrayBuffer();   // 只在内存里
    const got = await this.unzipPanorama(buf);
    if (got.length !== 6) throw new Error('这个版本的 jar 里没有六张全景图（' + ver + '）');
    (this._jarCache || (this._jarCache = {}))[ver] = got;
    return Promise.all(got.map((u) => this.img(u)));
  },

  // 从 jar（zip）里解出 panorama_0..5.png，返回六个 blob 地址（同源，能直接当 WebGL 纹理用）
  async unzipPanorama(buf) {
    const dv = new DataView(buf);
    let eo = -1;
    const stop = Math.max(0, buf.byteLength - 65558);
    for (let i = buf.byteLength - 22; i >= stop; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eo = i; break; }
    }
    if (eo < 0) throw new Error('读不懂这个 jar（找不到目录）');
    const total = dv.getUint16(eo + 10, true);
    const cd = dv.getUint32(eo + 16, true);
    const want = {};
    let p = cd;
    for (let n = 0; n < total; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nlen));
      const m = /panorama_?([0-5])\.png$/i.exec(name);
      if (m) want[m[1]] = { method, csize, lho };
      p += 46 + nlen + elen + clen;
    }
    if (Object.keys(want).length !== 6) return [];
    const out = [];
    for (const k of ['0', '1', '2', '3', '4', '5']) {
      const e = want[k];
      const nl = dv.getUint16(e.lho + 26, true);
      const xl = dv.getUint16(e.lho + 28, true);
      const start = e.lho + 30 + nl + xl;
      const raw = new Uint8Array(buf, start, e.csize);
      let data;
      if (e.method === 0) data = raw;
      else {
        const st = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        data = new Uint8Array(await new Response(st).arrayBuffer());
      }
      out.push(URL.createObjectURL(new Blob([data], { type: 'image/png' })));
    }
    return out;
  },
  // 现场从官方服务器取（跨域，但只是画出来显示，不读像素）
  async loadRemote(ver) {
    if (!this.ge13(ver)) throw new Error('Minecraft ' + ver + ' 这个版本太老，客户端 jar 里没有主界面全景图');
    let j = this._mani;
    if (!j) {
      for (const u of ['https://launchermeta.mojang.com/mc/game/version_manifest_v2.json', 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json']) {
        try {
          const r = await fetch(u, { cache: 'no-store' });
          if (!r.ok) continue;
          const k = await r.json();
          if (k && Array.isArray(k.versions)) { j = this._mani = k; break; }
        } catch (e) { }
      }
    }
    if (!j) throw new Error('连不上 Mojang，这一版先取不到图');
    const v = j.versions.find((x) => x.id === ver);
    if (!v) throw new Error('Mojang 清单里没有 ' + ver);
    const meta = await (await fetch(v.url)).json();
    const ai = await (await fetch(meta.assetIndex.url)).json();
    const hs = [];
    for (let i = 0; i < 6; i++) {
      const o = ai.objects && ai.objects['minecraft/textures/gui/title/background/panorama_' + i + '.png'];
      if (!o) throw new Error('Minecraft ' + ver + ' 的资源索引里没有全景图');
      hs.push(o.hash);
    }
    const base = 'https://resources.download.minecraft.net/';
    return Promise.all(hs.map((h) => this.img(base + h.slice(0, 2) + '/' + h)));
  },

  // 四张 90° 的侧面拼成一圈。原版是站在立方体里转视角看的，直接并排会两头拉伸，
  // 所以这里按「角度」重采样（每列的视角角是 atan 分布），拼出来才是绕一圈看的效果。
  compose(imgs) {
    const w = imgs[0].naturalWidth || 1024, h = imgs[0].naturalHeight || 1024;
    const cv = document.createElement('canvas');
    cv.width = w * 4; cv.height = h;
    const x = cv.getContext('2d');
    x.imageSmoothingEnabled = true;
    const half = Math.tan(Math.PI / 4);
    for (let f = 0; f < 4; f++) {
      const im = imgs[f];
      for (let i = 0; i < w; i++) {
        const t = (i + 0.5) / w;
        const ang = (t - 0.5) * (Math.PI / 2);            // 这一列是面内 -45° ~ 45°
        const u = ((Math.tan(ang) / half) + 1) / 2 * w;   // 对应到原图的列
        const su = Math.max(0, Math.min(w - 1.001, u));
        x.drawImage(im, su, 0, 1, h, f * w + i, 0, 1, h);
      }
    }
    return cv;
  },

  shown() { return !!(this.glReady || this.strip); },

  // ---- 背景层：真摆一个正方体（CSS 3D）----
  // 为什么不用 WebGL：1.15 起官方把全景图挪到了资源库，那个 CDN 不给跨域读像素，进不了纹理。
  // 但 CSS 的 background-image 不受这条限制，跨域图照样能摆成立方体，透视还由浏览器自己算。
  mount3d() {
    if (this.stage) return true;
    try {
      if (!document.getElementById('__bgspin')) {
        const s = document.createElement('style');
        s.id = '__bgspin';
        s.textContent = '@keyframes __bgspin{from{transform:rotateY(0deg)}to{transform:rotateY(-360deg)}}';
        document.head.appendChild(s);
      }
      const st = document.createElement('div');
      st.style.cssText = 'position:fixed;inset:0;overflow:hidden;pointer-events:none;display:none;';
      const cu = document.createElement('div');
      cu.style.cssText = 'position:absolute;left:50%;top:50%;transform-style:preserve-3d;';
      st.appendChild(cu);
      const veil = document.createElement('div');
      veil.style.cssText = 'position:absolute;inset:0;pointer-events:none;background:rgba(0,0,0,.22);' +
        'box-shadow:inset 0 60px 90px -40px rgba(0,0,0,.55),inset 0 -70px 90px -40px rgba(0,0,0,.58);';
      st.appendChild(veil);
      const uiCv = document.getElementById('ui');       // 插在 #gl 之后、#ui 之前
      if (uiCv && uiCv.parentNode) uiCv.parentNode.insertBefore(st, uiCv);
      else document.body.appendChild(st);
      this.stage = st; this.cube = cu;
      return true;
    } catch (e) { return false; }
  },

  // 六张图按 0 北 1 东 2 南 3 西 4 上 5 下 摆进立方体，绕竖轴 3 分钟一圈
  build3d(urls) {
    if (!urls || urls.length < 6) return false;
    if (!this.mount3d()) return false;
    const S = Math.max(200, Math.round(window.innerHeight || document.documentElement.clientHeight || 720));
    this.stage.style.perspective = (S / 2) + 'px';      // 垂直视角 90°，和官方截这六张图时一致
    this.cube.style.width = S + 'px';
    this.cube.style.height = S + 'px';
    this.cube.style.margin = (-S / 2) + 'px 0 0 ' + (-S / 2) + 'px';
    const tf = [
      'translateZ(' + (-S / 2) + 'px)',
      'translateX(' + (S / 2) + 'px) rotateY(-90deg)',
      'translateZ(' + (S / 2) + 'px) rotateY(180deg)',
      'translateX(' + (-S / 2) + 'px) rotateY(90deg)',
      'translateY(' + (-S / 2) + 'px) rotateX(-90deg)',
      'translateY(' + (S / 2) + 'px) rotateX(90deg)',
    ];
    this.cube.innerHTML = '';                 // 逐个建：用 innerHTML 拼 style 会被地址里的引号截断
    for (let i = 0; i < 6; i++) {
      const f = document.createElement('div');
      f.style.position = 'absolute';
      f.style.left = '-0.5px'; f.style.top = '-0.5px';
      f.style.width = (S + 1) + 'px'; f.style.height = (S + 1) + 'px';
      f.style.background = '#000 center/100% 100% no-repeat';
      f.style.backfaceVisibility = 'hidden';
      f.style.transform = tf[i];
      f.style.backgroundImage = 'url("' + urls[i] + '")';
      this.cube.appendChild(f);
    }
    this.cube.style.animation = 'none';
    void this.cube.offsetWidth;
    this.cube.style.animation = '__bgspin 180s linear infinite';
    return true;
  },

  // 标题界面每帧调一次：亮出这一层，并把 #gl 让开（那层是不透明的场景，会让背景看不见）
  present() {
    if (!this.stage) return;
    this.heart = performance.now();
    if (this.stage.style.display !== 'block') {
      this.stage.style.display = 'block';
      const gl = document.getElementById('gl');
      if (gl) { if (!gl.dataset.bgOpacity) gl.dataset.bgOpacity = gl.style.opacity || '-'; gl.style.opacity = '0'; }
    }
    if (!this.watch) {
      this.watch = setInterval(() => {
        if (performance.now() - this.heart > 400) this.hide3d();
      }, 150);
    }
  },

  hide3d() {
    if (this.stage && this.stage.style.display !== 'none') this.stage.style.display = 'none';
    const gl = document.getElementById('gl');
    if (gl && gl.dataset.bgOpacity) {
      gl.style.opacity = gl.dataset.bgOpacity === '-' ? '' : gl.dataset.bgOpacity;
      delete gl.dataset.bgOpacity;
    }
  },
  async ensure() {
    const want = this.resolve();
    if (!want) { this.fail = '本机还没有可用的背景，先联网点一次「检查新版本」'; return; }
    if (this.busy) return;
    if (want === this.ver && this.shown()) return;
    this.busy = true; this.fail = ''; this.strip = null; this.ver = ''; this.glReady = false;
    try {
      let imgs = null;
      if (this.local.includes(want)) {
        try { imgs = await this.loadLocal(want); } catch (e) { imgs = null; }          // 本机如果预存过就直接用
      }
      if (!imgs && this.cmp(want, '1.15.2') >= 0) {
        imgs = await this.loadRemote(want);                                            // 1.15 起 jar 里只剩几十字节的占位图，别白下 27 MB
      }
      if (!imgs) {
        try {
          imgs = await this.loadJar(want);                                             // 老版本：真图就在 client.jar 里
          if (!imgs || imgs.length < 6 || !imgs[0] || imgs[0].width < 64) throw new Error('jar 里只有占位图');
        } catch (e) {
          this.jarFail = e.message || '';
          imgs = await this.loadRemote(want);
        }
      }
      if (this.useGL && this.build3d(imgs.map((i) => i.src))) { this.glReady = true; this.strip = null; }
      else { this.strip = null; this.glReady = false; }
      this.ver = want;
      this.t0 = 0;
    } catch (e) {
      this.fail = e.message || '背景加载失败';
    }
    this.busy = false;
  },

  // 标题界面：把立方体渲染出来铺满整屏，按原版节奏慢慢转（Java 版约 3 分钟一圈）
  drawBg(ui) {
    const c = ui.ctx, W = ui.w, H = ui.h;
    if (!this.t0) this.t0 = performance.now();
    if (this.glReady) {
      return;                                  // 背景由 CSS 立方体那层铺满，这里不用再画
    } else if (this.strip) {
      const img = this.strip, iw = img.width, ih = img.height;
      const s = H / ih;
      const sw = Math.min(iw, W / s);
      const frac = (((performance.now() - this.t0) / 1000) % 180) / 180;
      const sx = (frac * iw) % iw;
      const src = (x0, w0, dx) => c.drawImage(img, x0, 0, w0, ih, dx, 0, w0 * s, H);
      if (sx + sw <= iw) src(sx, sw, 0);
      else { const a = iw - sx; src(sx, a, 0); src(0, sw - a, a * s); }
    } else { c.fillStyle = '#000000'; c.fillRect(0, 0, W, H); return; }
    c.fillStyle = 'rgba(0,0,0,0.22)';
    c.fillRect(0, 0, W, H);
    const grd = c.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, 'rgba(0,0,0,0.30)');
    grd.addColorStop(0.45, 'rgba(0,0,0,0)');
    grd.addColorStop(1, 'rgba(0,0,0,0.32)');
    c.fillStyle = grd;
    c.fillRect(0, 0, W, H);
  },

  // 过渡用的场景（图还没到之前，先显示程序生成的场景，避免黑屏）
  scene() {
    if (typeof TITLE_SCENES === 'undefined' || !TITLE_SCENES.length) return null;
    return TITLE_SCENES[(Math.random() * TITLE_SCENES.length) | 0];
  },
};

// ---- 标题界面：用官方图替换掉原来的背景 ----
(() => {
  if (typeof UI === 'undefined' || typeof TitleScreen === 'undefined' || typeof MenuScreen === 'undefined') return;
  const draw = MenuScreen.prototype.draw;
  TitleScreen.prototype.draw = function (ui) {
    if (TitleBg.shown()) {
      TitleBg.present();       // 亮出 CSS 立方体背景层
      TitleBg.drawBg(ui);
      const b = this.blurBg, d = this.bgDim;
      this.blurBg = false; this.bgDim = 0;
      try { draw.call(this, ui); } finally { this.blurBg = b; this.bgDim = d; }
      return;
    }
    TitleBg.hide3d();
    if (!TitleBg.busy) TitleBg.ensure();
    return draw.call(this, ui);
  };
})();

class TitleBgScreen extends MenuScreen {
  constructor(game, parent) {
    super(game, '主界面背景');
    this.parent = parent;
    this.pauses = game.state === 'play';
    this.titleY = 12;
    this.note = '';
    this.page = 0;
    this.perPage = 16;
    this.busy = false;
    this.orig = TitleBg.current();
  }
  list() { return TitleBg.versions(); }
  layout() {
    const u = this.game.ui, cx = u.w / 2, n = this.list().length, pages = Math.max(1, Math.ceil(n / this.perPage));
    this.page = Math.min(this.page, pages - 1);
    this.widgets = [
      { x: cx - 150, y: 30, w: 300, h: 20, label: () => (this.busy ? '正在检查新版本…' : '检查新版本（联网从 Mojang 获取）'), enabled: !this.busy, onClick: () => this.check() },
      { x: cx - 150, y: u.h - 27, w: 60, h: 20, label: '上一页', enabled: this.page > 0, onClick: () => { this.page--; this.layout(); } },
      { x: cx - 86, y: u.h - 27, w: 110, h: 20, label: () => `${this.page + 1} / ${pages}`, enabled: false },
      { x: cx + 28, y: u.h - 27, w: 60, h: 20, label: '下一页', enabled: this.page < pages - 1, onClick: () => { this.page++; this.layout(); } },
      { x: cx + 92, y: u.h - 27, w: 60, h: 20, label: '完成', onClick: () => this.closeScreen() },
    ];
  }
  async check() {
    if (this.busy) return;
    this.busy = true; this.layout();
    try {
      const r = await TitleBg.checkNew();
      this.say(`已获取 ${r.total} 个版本${r.added ? '，新增 ' + r.added + ' 个' : ''}`);
    } catch (e) { this.say(e.message, true); }
    this.busy = false; this.layout();
  }
  say(t, bad) { this.note = t; this.noteColor = bad ? '#FF5555' : '#A0A0A0'; this.layout(); }
  cells() {
    const u = this.game.ui, cx = u.w / 2, cw = 146, ch = 20, out = [];
    const list = this.list();
    for (let i = 0; i < this.perPage; i++) {
      const k = this.page * this.perPage + i;
      if (k >= list.length) break;
      const col = i % 2, row = Math.floor(i / 2);
      out.push({ v: list[k], x: cx - 150 + col * 154, y: 62 + row * 24, w: cw, h: ch });
    }
    return out;
  }
  mouseDown(ui, mx, my, b) {
    for (const c of this.cells()) {
      if (mx >= c.x && mx < c.x + c.w && my >= c.y && my < c.y + c.h) {
        if (c.v.old) { this.say('Minecraft ' + c.v.id + ' 这个版本太老，客户端 jar 里没有主界面全景图', true); return; }
        TitleBg.set(c.v.id);
        this.say('已选择：' + c.v.name + '（点「完成」就换成它的官方背景）');
        return;
      }
    }
    super.mouseDown(ui, mx, my, b);
  }
  drawExtra(ui) {
    const c = ui.ctx, curs = TitleBg.current();
    for (const cell of this.cells()) {
      const on = cell.v.id === curs;
      c.fillStyle = on ? '#FFA500' : (cell.v.old ? 'rgba(40,40,40,0.85)' : 'rgba(30,30,30,0.85)');
      c.fillRect(cell.x, cell.y, cell.w, cell.h);
      c.strokeStyle = on ? '#FFD24A' : '#5A5A5A';
      c.lineWidth = 1;
      c.strokeRect(cell.x + 0.5, cell.y + 0.5, cell.w - 1, cell.h - 1);
      const nm = cell.v.name + (cell.v.old ? '（无）' : cell.v.local ? '' : ' · 需联网');
      Font.draw(c, fitText(nm, cell.w - 6), cell.x + 4, cell.y + 6, cell.v.old ? '#777777' : on ? '#FFFFFF' : '#DDDDDD');
    }
    Font.center(c, '用的是 Mojang 官方各版本自带的标题全景图（原版就是这张）', ui.w / 2, 52, '#808080');
    const cur = this.list().find((v) => v.id === curs);
    Font.center(c, `当前：${cur ? cur.name : '随机'}`, ui.w / 2, ui.h - 44, '#A0A0A0');
    if (this.note) Font.center(c, fitText(this.note, ui.w - 16), ui.w / 2, ui.h - 58, this.noteColor || '#A0A0A0');
  }
  onEsc() { this.closeScreen(); }
  closeScreen() {
    const g = this.game;
    const changed = TitleBg.current() !== this.orig;
    if (changed && g.state === 'title') {
      TitleBg.strip = null; TitleBg.glReady = false; TitleBg.ver = '';   // 换了版本：重新取图
      try { g.startTitle(); return; } catch (e) { }
    }
    g.ui.open(this.parent);
  }
}
TitleBg.load();

