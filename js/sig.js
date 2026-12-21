'use strict';
// ---------------------------------------------------------------------------
// 多人游戏（不需要任何人自建服务器）。p2p.js 里的 LocalHost / LocalGuest 已经把整个世界同步做好了：房主在自己
// 的单人世界里跑整个世界，朋友通过 WebRTC DataChannel 点对点连进来。唯一缺的是牵线（交换 SDP / ICE 信令）。
// 这里给 LocalHost / LocalGuest 注入两种与 WebSocket 同接口的信令传输：
//   1) 自动信令（邀请码直接加入）：借公共 MQTT 消息通道（broker.emqx.io 等公开 broker，无需账号）交换信令，
//      连上以后游戏数据走 DataChannel 直连，不经过它。信号只含连接信息，房间码就是话题名。
//   2) 手动连接码：完全不依赖任何第三方服务。房主生成一段文本（gzip + base64url），朋友粘贴后得到应答码，
//      房主粘贴应答码即打通。内容就是普通聊天的两段文字，QQ / 微信都能发。
// ---------------------------------------------------------------------------
const SIG_STUN_URLS = ['stun:stun.chat.bilibili.com:3478', 'stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'];
// 可选 TURN 中继（对称型 NAT 直连失败时转一手）。填在「开房间 → 中继设置」里，只存在本机浏览器；
// 房主配好后随信令 / 邀请码发给客人，客人不用自己填。SIG_TURN_KEY 的格式：{ url: 'turn:host:3478?transport=udp …', user, pass }
const SIG_TURN_KEY = 'omc_turn';
function sigTurnCfg() {
  try { const o = JSON.parse(localStorage.getItem(SIG_TURN_KEY) || 'null'); return o && o.url ? o : null; } catch (e) { return null; }
}
function sigIce() {
  const iceServers = [{ urls: SIG_STUN_URLS }], t = sigTurnCfg();
  if (t && t.url) {
    const urls = String(t.url).split(/[\s,]+/).filter(Boolean);
    if (urls.length) iceServers.push({ urls, username: String(t.user || ''), credential: String(t.pass || '') });
  }
  return { iceServers };
}
const SIG_MQTT_URLS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker-cn.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const sigEnc = new TextEncoder(), sigDec = new TextDecoder();
const sigRnd = (n = 8) => { const A = 'abcdefghjkmnpqrstuvwxyz23456789', r = crypto.getRandomValues(new Uint8Array(n)); let s = ''; for (let i = 0; i < n; i++) s += A[r[i] % A.length]; return s; };
const sigMakeCode = (n = 8) => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint8Array(n)); let s = ''; for (let i = 0; i < n; i++) s += A[r[i] % A.length]; return s; };
const sigCodeOnly = (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const sigMyName = (g) => ((typeof Account !== 'undefined' && Account.loggedIn && Account.name) || g.settings.netName || '玩家').slice(0, 16);
const sigCat = (...arrs) => { let n = 0; for (const a of arrs) n += a.length; const o = new Uint8Array(n); let p = 0; for (const a of arrs) { o.set(a, p); p += a.length; } return o; };

function sigB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function sigUnB64(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
async function sigGzip(u8) {
  const cs = new CompressionStream('gzip'), w = cs.writable.getWriter();
  const done = new Response(cs.readable).arrayBuffer();
  await w.write(u8); await w.close();
  return new Uint8Array(await done);
}
async function sigGunzip(u8) {
  const ds = new DecompressionStream('gzip'), w = ds.writable.getWriter();
  const done = new Response(ds.readable).arrayBuffer();
  await w.write(u8); await w.close();
  return new Uint8Array(await done);
}
// a connection code: OMC1G + base64url(gzip(json)) or OMC1P + base64url(json) where the browser has no CompressionStream
async function sigEncode(o) {
  const raw = sigEnc.encode(JSON.stringify(o));
  if (typeof CompressionStream === 'function' && typeof Response === 'function') {
    try { return 'OMC1G' + sigB64(await sigGzip(raw)); } catch (e) { }
  }
  return 'OMC1P' + sigB64(raw);
}
async function sigDecode(text) {
  const t = String(text || '').replace(/[\s\u200b-\u200d\ufeff]+/g, '');
  if (!/^OMC1[GP]/.test(t)) throw new Error('这不是 OpusMC 的连接码（开头应该是 OMC1）');
  let raw = sigUnB64(t.slice(5));
  if (t[4] === 'G') {
    if (typeof DecompressionStream !== 'function') throw new Error('这个浏览器解不开压缩连接码，请换 Chrome / Edge');
    raw = await sigGunzip(raw);
  }
  let o; try { o = JSON.parse(sigDec.decode(raw)); } catch (e) { throw new Error('连接码不完整（可能复制时少了字符）'); }
  if (!o || o.v !== 1 || !Array.isArray(o.sig)) throw new Error('连接码版本不对');
  return o;
}
// wait until ICE gathering has finished (or max ms): a manual code must carry every candidate
function sigWaitIce(pc, max = 5000) {
  return new Promise((res) => {
    if (!pc || pc.iceGatheringState === 'complete') return res();
    let t = 0;
    const done = () => { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', chk); res(); };
    const chk = () => { if (pc.iceGatheringState === 'complete') done(); };
    pc.addEventListener('icegatheringstatechange', chk);
    t = setTimeout(done, max);
  });
}
async function sigClipboardText() {
  try { if (navigator.clipboard && navigator.clipboard.readText) return await navigator.clipboard.readText(); } catch (e) { }
  return null;
}

// ================================ 公共消息通道（自动信令） ================================
// 话题：opusmc/v1/<房间码>/h（发给房主）、opusmc/v1/<房间码>/g/<gid>（发给某个客人）；
// 房间列表：opusmc/v1/lobby/<房间码>，房主每隔几秒发一条保留消息（retained，MQTT 会替后来订阅的人留着最后一条），关房间时发空消息删掉
const SIG_PREFIX = 'opusmc/v1/';
const sigTopicMatch = (filter, topic) => {
  const f = filter.split('/'), t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
};
class MqttBus {
  constructor(url, prefix) { this.url = url; this.prefix = prefix; this.buf = new Uint8Array(0); this.subs = new Map(); this.waiters = new Map(); this.pid = 1; this.closed = false; this.ka = 0; }
  _topic(chan) { return this.prefix + chan; }
  _str(s) { const b = sigEnc.encode(s), o = new Uint8Array(2 + b.length); o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2); return o; }
  _packet(type, body) {
    const len = []; let n = body.length;
    do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
    const o = new Uint8Array(1 + len.length + body.length); o[0] = type; o.set(len, 1); o.set(body, 1 + len.length); return o;
  }
  _raw(bytes) { if (this.ws && this.ws.readyState === 1) this.ws.send(bytes); }
  connect() {
    return new Promise((res, rej) => {
      if (typeof WebSocket === 'undefined') return rej(new Error('这个浏览器不支持 WebSocket'));
      let ws; try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch (e) { return rej(e); }
      ws.binaryType = 'arraybuffer';
      let settled = false, timer = 0;
      const fail = (e) => { if (settled) return; settled = true; clearTimeout(timer); try { ws.close(); } catch (e2) { } rej(e instanceof Error ? e : new Error('MQTT 连接失败')); };
      timer = setTimeout(() => fail(new Error('MQTT 连接超时')), 6000);
      ws.onopen = () => {
        const body = sigCat(this._str('MQTT'), new Uint8Array([4, 0x02, 0, 30]), this._str('omc' + sigRnd(12)));
        ws.send(this._packet(0x10, body));
      };
      ws.onmessage = (e) => { if (typeof e.data !== 'string') this._feed(new Uint8Array(e.data)); };
      ws.onerror = () => { if (!settled) fail(new Error('MQTT 连接失败')); else this._down(); };
      ws.onclose = () => { if (!settled) fail(new Error('MQTT 连接断开')); else this._down(); };
      this._onConnack = (rc) => {
        if (rc !== 0) return fail(new Error('MQTT 被拒绝（' + rc + '）'));
        if (settled) return; settled = true; clearTimeout(timer);
        this.ka = setInterval(() => this._raw(new Uint8Array([0xC0, 0])), 15000);
        res();
      };
    });
  }
  _down() {
    if (this.closed) return; this.closed = true; clearInterval(this.ka);
    for (const w of this.waiters.values()) w(false); this.waiters.clear();
    if (this.onDown) try { this.onDown(); } catch (e) { }
  }
  _feed(chunk) {
    this.buf = sigCat(this.buf, chunk);
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      let mult = 1, len = 0, i = 1, d;
      do { if (i >= b.length) return; d = b[i++]; len += (d & 127) * mult; mult *= 128; } while (d & 128);
      if (b.length < i + len) return;
      this._pkt(b[0], b.subarray(i, i + len));
      this.buf = b.slice(i + len);
    }
  }
  _pkt(first, body) {
    const type = first >> 4;
    if (type === 2) { this._onConnack && this._onConnack(body[1]); return; }
    if (type === 9) { const id = (body[0] << 8) | body[1], w = this.waiters.get(id); if (w) { this.waiters.delete(id); w(true); } return; }
    if (type === 3) {
      const qos = (first >> 1) & 3, tl = (body[0] << 8) | body[1];
      let topic = ''; for (let k = 0; k < tl; k++) topic += String.fromCharCode(body[2 + k]);
      let o = 2 + tl; if (qos > 0) o += 2;
      const text = sigDec.decode(body.subarray(o));
      for (const [f, cb] of this.subs) if (f === topic || (f.indexOf('+') >= 0 || f.indexOf('#') >= 0) && sigTopicMatch(f, topic)) { try { cb(text, topic); } catch (e) { console.warn('sig mqtt', e); } }
    }
  }
  subscribe(chan, cb) {
    const topic = this._topic(chan); this.subs.set(topic, cb);
    if (this.closed) return Promise.reject(new Error('MQTT 已断开'));
    return new Promise((res, rej) => {
      const id = this.pid++ & 0xffff;
      const t = setTimeout(() => { this.waiters.delete(id); res(true); }, 4000); // (SUBACK 没来也往下走：多半还是能收到)
      this.waiters.set(id, (ok) => { clearTimeout(t); if (ok) res(true); else rej(new Error('MQTT 已断开')); });
      this._raw(this._packet(0x82, sigCat(new Uint8Array([id >> 8, id & 255]), this._str(topic), new Uint8Array([0]))));
    });
  }
  publishTopic(topic, text, retain) { if (!this.closed) this._raw(this._packet(retain ? 0x31 : 0x30, sigCat(this._str(topic), sigEnc.encode(text)))); }
  publish(chan, text, retain) { this.publishTopic(this._topic(chan), text, retain); }
  close() {
    if (this.closed) return; this.closed = true; clearInterval(this.ka);
    try { this._raw(new Uint8Array([0xE0, 0])); } catch (e) { }
    try { this.ws && this.ws.close(); } catch (e) { }
  }
}

async function sigOpenMqtt(prefix, chan, cb) {
  let last = null;
  for (const url of SIG_MQTT_URLS) {
    const bus = new MqttBus(url, prefix);
    try { await bus.connect(); await bus.subscribe(chan, cb); return bus; }
    catch (e) { last = e; try { bus.close(); } catch (e2) { } }
  }
  throw last || new Error('公共信令通道连不上');
}
async function sigOpenBus(code, chan, cb) {
  try { return await sigOpenMqtt(SIG_PREFIX + code + '/', chan, cb); }
  catch (e) { console.warn('sig bus', e); throw new Error('公共信令通道连不上（可能网络限制）：请让房主改用「手动连接码开房间」'); }
}

// 房间列表：订阅全部房间公告（opusmc/v1/lobby/+），保留消息让刚打开界面的人立刻看到已有房间
class LobbyWatch {
  constructor(onChange) { this.onChange = onChange; this.rooms = new Map(); this.bus = null; this.closed = false; this._t = 0; }
  async start() {
    try {
      this.bus = await sigOpenMqtt(SIG_PREFIX, 'lobby/+', (text, topic) => this._msg(text, topic));
      if (this.closed) { try { this.bus.close(); } catch (e) { } return; }
      this.bus.onDown = () => { if (!this.closed) { this.rooms.clear(); this.failed = true; this._changed(); } };
      this.loaded = true;
      this._changed();
    } catch (e) { console.warn('lobby', e); if (!this.closed) { this.loaded = true; this.failed = true; this._changed(); } }
  }
  _msg(text, topic) {
    const code = String(topic || '').split('/').pop();
    if (!/^[A-Z0-9]{4,12}$/.test(code)) return;
    if (!text) this.rooms.delete(code);
    else {
      let m; try { m = JSON.parse(text); } catch (e) { return; }
      if (!m || typeof m !== 'object') return;
      this.rooms.set(code, { code, n: String(m.n || '世界').slice(0, 24), h: String(m.h || '房主').slice(0, 16), p: Math.max(1, +m.p || 1), mx: Math.max(1, +m.mx || P2P_MAX), m: GM_CN[m.m] ? m.m : 'survival', ts: +m.ts || 0 });
    }
    this._changed();
  }
  _changed() { clearTimeout(this._t); this._t = setTimeout(() => { if (!this.closed && this.onChange) this.onChange(); }, 150); }
  // 房主没了心跳（关掉页面等）：保留消息还在 broker 上，超过 25 秒的当成不存在
  list() { const now = Date.now(); return [...this.rooms.values()].filter((r) => now - r.ts < 25000).sort((a, b) => (b.p - a.p) || (b.ts - a.ts)); }
  stop() { this.closed = true; clearTimeout(this._t); try { this.bus && this.bus.close(); } catch (e) { } }
}

// ================================ 信令传输：与 WebSocket 同接口 ================================
class SigSocketBase {
  constructor() { this.readyState = 0; this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null; }
  _recv(obj) {
    if (this.readyState !== 1 || !this.onmessage) return;
    try { this.onmessage({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); } catch (e) { console.warn('sig onmessage', e); }
  }
  _open() { if (this.readyState !== 0) return; this.readyState = 1; if (this.onopen) try { this.onopen({}); } catch (e) { console.warn('sig onopen', e); } }
  _error(reason) { if (this.onmessage) try { this.onmessage({ data: JSON.stringify({ t: 'error', reason }) }); } catch (e) { } }
  _closed() { if (this.readyState === 3) return; this.readyState = 3; if (this.onclose) try { this.onclose({}); } catch (e) { } }
}

class AutoSigHostSocket extends SigSocketBase {
  // info(): { name: 世界名, host: 房主名, mode: 游戏模式 }，用来在「多人游戏」的房间列表里显示这个房间
  constructor(code, info) { super(); this.code = code; this.info = info || null; this.mode = 'auto'; this.peerTimeout = 90000; this.hostName = 'Host'; this.guests = new Map(); this.bus = null; this.lobbyTimer = 0; this.lobbyWorker = null; this.retryTimer = 0; this.wakeLock = null; this._onVis = null; this.closing = false; this.reconnects = 0; }
  async start() {
    try {
      this.bus = await sigOpenBus(this.code, 'h', (text) => this._fromGuest(text));
      this.bus.onDown = () => { this.bus = null; this._reconnect(); }; // 挂房：信令掉线不关房间，已经在线的客人走 DataChannel 不受影响
      this._open();
      this._lobby();
      this._startTimers();
      this._keepAwake();
    } catch (e) { this._error(e.message || '自动信令通道连不上'); this._closed(); }
  }
  // 房间心跳用 Worker 计时：后台标签页里 setInterval 会被浏览器降频到一分钟一次，房间就从列表里消失了
  _startTimers() {
    clearInterval(this.lobbyTimer);
    this.lobbyTimer = setInterval(() => this._lobby(), 6000);
    try {
      if (this.lobbyWorker) this.lobbyWorker.terminate();
      const src = 'let t=0;onmessage=e=>{clearInterval(t);if(e.data==="start")t=setInterval(()=>postMessage(1),6000)}';
      const w = this.lobbyWorker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      w.onmessage = () => this._lobby();
      w.postMessage('start');
    } catch (e) { this.lobbyWorker = null; }
  }
  async _reconnect() {
    if (this.closing || this.readyState === 3 || this.retryTimer) return;
    const tick = async () => {
      this.retryTimer = 0;
      if (this.closing || this.readyState === 3) return;
      try {
        const bus = await sigOpenBus(this.code, 'h', (text) => this._fromGuest(text));
        if (this.closing || this.readyState === 3) { try { bus.close(); } catch (e) { } return; }
        this.bus = bus; bus.onDown = () => { this.bus = null; this._reconnect(); };
        this.reconnects++;
        this._lobby();
      } catch (e) {
        this.retryTimer = setTimeout(tick, Math.min(10000, 2000 + 1000 * this.reconnects++));
      }
    };
    this.retryTimer = setTimeout(tick, 1500);
  }
  // 屏幕常亮：挂房时别让系统锁屏休眠
  async _keepAwake() {
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
    const req = async () => {
      if (this.closing || this.wakeLock || document.visibilityState !== 'visible') return;
      try { this.wakeLock = await navigator.wakeLock.request('screen'); this.wakeLock.addEventListener('release', () => { this.wakeLock = null; }); } catch (e) { }
    };
    this._onVis = () => req();
    document.addEventListener('visibilitychange', this._onVis);
    req();
  }
  _releaseWake() { try { this._onVis && document.removeEventListener('visibilitychange', this._onVis); } catch (e) { } this._onVis = null; try { this.wakeLock && this.wakeLock.release(); } catch (e) { } this.wakeLock = null; }
  _lobby() {
    if (!this.bus || this.readyState === 3) return;
    const i = (this.info && this.info()) || {};
    try {
      this.bus.publishTopic(SIG_PREFIX + 'lobby/' + this.code, JSON.stringify({ n: i.name || '世界', h: this.hostName, p: Math.min(P2P_MAX, 1 + this.guests.size), mx: P2P_MAX, m: i.mode || 'survival', ts: Date.now() }), true);
    } catch (e) { }
  }
  _fromGuest(text) {
    let m; try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join' && typeof m.gid === 'string' && /^[a-z0-9]{6,16}$/.test(m.gid)) {
      const known = this.guests.has(m.gid), name = String(m.name || '玩家').slice(0, 16);
      this.guests.set(m.gid, { name });
      if (!known) { this._recv({ t: 'peer', id: m.gid, name }); this._lobby(); }
      this.bus.publish('g/' + m.gid, JSON.stringify({ t: 'joined', host: this.hostName, ice: sigIce() }));
    } else if (m.t === 'signal' && typeof m.from === 'string' && this.guests.has(m.from)) {
      this._recv({ t: 'signal', from: m.from, data: m.data });
    } else if (m.t === 'bye' && typeof m.gid === 'string') {
      this.guests.delete(m.gid); this._recv({ t: 'gone', id: m.gid }); this._lobby();
    }
  }
  send(str) {
    let o; try { o = JSON.parse(str); } catch (e) { return; }
    if (o.t === 'host') {
      this.hostName = String(o.name || 'Host').slice(0, 16);
      this._recv({ t: 'hosted', ice: sigIce(), host: this.hostName });
      this._lobby();
      return;
    }
    if (!this.bus) return;
    if (o.t === 'signal' && typeof o.to === 'string') this.bus.publish('g/' + o.to, JSON.stringify({ t: 'signal', from: 'h', data: o.data }));
    else if (o.t === 'leave' && typeof o.id === 'string') { this.guests.delete(o.id); this.bus.publish('g/' + o.id, JSON.stringify({ t: 'gone', id: o.id })); this._lobby(); }
  }
  close() {
    if (this.readyState === 3) return;
    this.closing = true;
    clearInterval(this.lobbyTimer); clearTimeout(this.retryTimer);
    try { this.lobbyWorker && this.lobbyWorker.terminate(); } catch (e) { } this.lobbyWorker = null;
    this._releaseWake();
    if (this.bus) {
      for (const gid of [...this.guests.keys()]) { try { this.bus.publish('g/' + gid, JSON.stringify({ t: 'closed' })); } catch (e) { } }
      try { this.bus.publishTopic(SIG_PREFIX + 'lobby/' + this.code, '', true); } catch (e) { }
      try { this.bus.close(); } catch (e) { }
    }
    this.readyState = 3; if (this.onclose) try { this.onclose({}); } catch (e) { }
  }
}

class AutoSigGuestSocket extends SigSocketBase {
  constructor(code) { super(); this.code = code; this.mode = 'auto'; this.connectTimeout = 60000; this.gid = sigRnd(10); this.guestName = 'Player'; this.joined = false; this.joinTimer = 0; this.bus = null; }
  async start() {
    try {
      this.bus = await sigOpenBus(this.code, 'g/' + this.gid, (text) => this._fromHost(text));
      this.bus.onDown = () => this._closed();
      this._open();
    } catch (e) { this._fail(e.message || '自动信令通道连不上'); }
  }
  _fail(reason) { if (this.readyState === 3) return; clearTimeout(this.joinTimer); this._error(reason); try { this.bus && this.bus.close(); } catch (e) { } this._closed(); }
  _fromHost(text) {
    let m; try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'joined') {
      clearTimeout(this.joinTimer); if (this.joined) return; this.joined = true;
      this._recv({ t: 'joined', host: String(m.host || '房主').slice(0, 16), ice: m.ice && m.ice.iceServers ? m.ice : sigIce() });
    } else if (m.t === 'signal' && this.joined) this._recv({ t: 'signal', data: m.data });
    else if (m.t === 'closed') this._recv({ t: 'closed' });
  }
  send(str) {
    let o; try { o = JSON.parse(str); } catch (e) { return; }
    if (!this.bus) return;
    if (o.t === 'join') {
      this.guestName = String(o.name || 'Player').slice(0, 16);
      this.bus.publish('h', JSON.stringify({ t: 'join', gid: this.gid, name: this.guestName }));
      clearTimeout(this.joinTimer);
      this.joinTimer = setTimeout(() => { if (!this.joined) this._fail('房主不在线，或者邀请码不对（也可以让房主改用「手动连接码开房间」）'); }, 15000);
    } else if (o.t === 'signal') this.bus.publish('h', JSON.stringify({ t: 'signal', from: this.gid, data: o.data }));
  }
  close() {
    if (this.readyState === 3) return;
    clearTimeout(this.joinTimer);
    if (this.bus) { try { this.bus.publish('h', JSON.stringify({ t: 'bye', gid: this.gid })); } catch (e) { } try { this.bus.close(); } catch (e) { } }
    this.readyState = 3; if (this.onclose) try { this.onclose({}); } catch (e) { }
  }
}

// ---- 手动连接码 ----
class ManualHostSocket extends SigSocketBase {
  constructor() {
    super();
    this.mode = 'manual'; this.peerTimeout = 30 * 60 * 1000; this.connectTimeout = 30 * 60 * 1000;
    this.hostName = 'Host'; this.invites = new Map();
  }
  start() { this._open(); }
  send(str) {
    let o; try { o = JSON.parse(str); } catch (e) { return; }
    if (o.t === 'host') { this.hostName = String(o.name || 'Host').slice(0, 16); this._recv({ t: 'hosted', ice: sigIce(), host: this.hostName }); return; }
    if (o.t === 'signal') { const inv = this.invites.get(o.to); if (inv) inv.sig.push(o.data); }
  }
  onPc(pc, id) { const inv = this.invites.get(id); if (inv) { inv.pc = pc; inv.readyP = sigWaitIce(pc); } }
  // a new guest to invite: the peer message LocalHost.addPeer would have got from the room service
  invite() {
    const id = 'p' + sigRnd(8), inv = { id, name: '朋友', sig: [], pc: null, readyP: new Promise(() => { }), code: '' };
    this.invites.set(id, inv);
    this._recv({ t: 'peer', id, name: inv.name });
    return inv;
  }
  async inviteCode(inv) { await inv.readyP; await new Promise((r) => setTimeout(r, 60)); inv.code = await sigEncode({ v: 1, r: 'h', id: inv.id, n: this.hostName, ice: sigIce(), sig: inv.sig }); return inv.code; }
  async acceptReply(text) {
    const rep = await sigDecode(text);
    if (rep.r !== 'g') throw new Error('这是房主的邀请码，不是朋友回给你的应答码');
    const inv = this.invites.get(rep.id);
    if (!inv) throw new Error('这个应答码不属于刚才生成的邀请码（可能已经连上了，或者邀请码是旧的）');
    inv.replyName = String(rep.n || '朋友').slice(0, 16);
    for (const d of rep.sig) this._recv({ t: 'signal', from: inv.id, data: d });
    return inv;
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; if (this.onclose) try { this.onclose({}); } catch (e) { } }
}

class ManualGuestSocket extends SigSocketBase {
  constructor(inv, name) {
    super();
    this.mode = 'manual'; this.connectTimeout = 30 * 60 * 1000;
    this.inv = inv; this.gid = inv.id; this.guestName = String(name || 'Player').slice(0, 16);
    this.hostName = String(inv.n || '房主').slice(0, 16);
    this.sigs = []; this.reply = ''; this.onReply = null;
  }
  start() { this._open(); }
  send(str) {
    let o; try { o = JSON.parse(str); } catch (e) { return; }
    if (o.t === 'join') {
      this.guestName = String(o.name || this.guestName).slice(0, 16);
      this._recv({ t: 'joined', host: this.hostName, ice: (this.inv.ice && this.inv.ice.iceServers) ? this.inv.ice : sigIce() });
      for (const d of this.inv.sig) this._recv({ t: 'signal', data: d });
    } else if (o.t === 'signal') this.sigs.push(o.data);
  }
  onPc(pc) {
    sigWaitIce(pc).then(async () => {
      await new Promise((r) => setTimeout(r, 60));
      this.reply = await sigEncode({ v: 1, r: 'g', id: this.gid, n: this.guestName, sig: this.sigs });
      if (this.onReply) try { this.onReply(this.reply); } catch (e) { }
    }).catch((e) => console.warn('sig reply', e));
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; if (this.onclose) try { this.onclose({}); } catch (e) { } }
}

// ================================ 界面 ================================
// a screen that takes a long text from Ctrl+V (or the clipboard button): no text field takes thousands of characters well
class PasteScreen extends MenuScreen {
  constructor(game, title) {
    super(game, title);
    this._onPaste = (e) => {
      if (this.game.ui.screen !== this) return;
      const dt = e.clipboardData || window.clipboardData; let s = '';
      try { s = dt ? dt.getData('text') : ''; } catch (err) { }
      if (s && s.trim()) { e.preventDefault(); e.stopPropagation(); try { this.onPaste(String(s)); } catch (err) { console.warn(err); } }
    };
    document.addEventListener('paste', this._onPaste, true);
  }
  close() { document.removeEventListener('paste', this._onPaste, true); }
}

// 多人游戏（标题界面）：在线房间列表 + 输入邀请码加入 + 手动连接码
class NetPlayScreen extends FormScreen {
  constructor(game, parent) {
    super(game, '多人游戏', parent);
    this.code = ''; this.field = 'code'; this.titleY = 14; this.shownCount = -1; this.err = '';
    this.lobby = new LobbyWatch(() => { if (this.game.ui.screen === this) this.layout(); });
    this.lobby.start();
    // 房间过期（房主直接关了页面）时只在不改变输入框焦点的情况下重排：数量变了才重排
    this._exp = setInterval(() => { if (this.game.ui.screen === this && this.lobby && this.lobby.list().length !== this.shownCount) this.layout(); }, 5000);
  }
  close() { clearInterval(this._exp); if (this.lobby) { this.lobby.stop(); this.lobby = null; } }
  layout() {
    const u = this.game.ui, cx = u.w / 2, rooms = this.lobby ? this.lobby.list() : [];
    this.shownCount = rooms.length;
    this.fields = {};
    this.addField('code', cx - 152, 150, 148, '或输入邀请码（6–12 位）', 12, sigCodeOnly);
    this.widgets = rooms.slice(0, 4).map((r, i) => ({
      x: cx - 160, y: 44 + i * 22, w: 320, h: 20,
      label: fitText(`${r.h} 的「${r.n}」　${r.p}/${r.mx} 人　${GM_CN[r.m] || ''}`, 308),
      tip: [`点一下直接加入 ${r.h} 的房间`, `邀请码 ${r.code} · 世界「${r.n}」· ${GM_CN[r.m] || r.m} · ${r.p}/${r.mx} 人`],
      onClick: () => this.join(r.code),
    }));
    this.widgets.push(
      { x: cx + 4, y: 150, w: 148, h: 20, gold: true, label: '加入房间', tip: ['用邀请码加入房主的房间：借公共消息通道牵线，连上后游戏数据点对点直连'], onClick: () => this.submit() },
      { x: cx - 152, y: 178, w: 148, h: 20, label: '手动连接码加入…', tip: ['完全不用任何第三方服务：粘贴房主发给你的连接码'], onClick: () => { this.game.ui.hideInput(); this.game.ui.open(new ManualGuestScreen(this.game, this.parent)); } },
      { x: cx + 4, y: 178, w: 148, h: 20, label: 'Java 服务器直连…', tip: ['用开源网页客户端（mcraft.fun）直连真正的 Minecraft Java 版服务器', '输入服务器地址即可，在新标签页打开'], onClick: () => { this.game.ui.hideInput(); this.game.ui.open(new JavaServerScreen(this.game, this)); } },
      { x: cx - 100, y: u.h - 30, w: 200, h: 20, label: '返回', onClick: () => this.back() },
    );
    this.focus(this.field);
  }
  join(code) {
    const g = this.game;
    g.ui.hideInput();
    sigJoinAuto(g, code, sigMyName(g), this.parent);
  }
  submit() {
    const g = this.game, code = sigCodeOnly(this.code);
    if (code.length < 4) { this.say('输入房主发给你的邀请码，或者点上面的房间、用「手动连接码加入」', true); this.focus('code'); return; }
    this.join(code);
  }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2, nt = this.note; this.note = ''; this.drawFields(ui); this.note = nt;
    const L = this.lobby, rooms = L ? L.list() : [];
    Font.draw(c, '在线房间' + (L && L.loaded && !L.failed ? `（${rooms.length}）` : ''), cx - 160, 32, '#A0A0A0');
    if (!L || !L.loaded) Font.center(c, '正在查找房间…', cx, 56, '#FFD24A');
    else if (L.failed) Font.center(c, fitText('房间列表连不上公共信令通道（可能网络限制）：可以直接输入邀请码碰碰运气，或让房主用「手动连接码开房间」', ui.w - 16), cx, 56, '#FFAA00');
    else if (!rooms.length) {
      Font.center(c, '暂时没有人在开房间', cx, 56, '#A0A0A0');
      Font.center(c, fitText('让房主进入单人世界 → 按 Esc → 点「开房间」，房间就会出现在这里', ui.w - 16), cx, 70, '#808080');
    }
    Font.center(c, fitText('开自己的房：单人世界按 Esc →「开房间」；直连正版 Java 服务器点「Java 服务器直连…」', ui.w - 8), cx, 204, '#808080');
    if (this.note) Font.center(c, fitText(this.note, ui.w - 8), cx, ui.h - 52, this.noteColor);
  }
  say(t, bad) { this.note = t; this.noteColor = bad ? '#FF6060' : '#FFD24A'; }
  onEsc() { this.back(); }
}

// 直连 Minecraft Java 版服务器：借开源网页客户端 zardoy/minecraft-web-client（mcraft.fun，MIT）在新标签页打开。
// 浏览器不能开原生 TCP，客户端经「代理」把 WebSocket 转成 TCP 连到 Java 服务器；协议解析、渲染都在那个页面里跑。
const JAVA_CLIENT = 'https://mcraft.fun/';
const JAVA_PROXIES = ['https://pwc.koyeb.app', 'https://proxy.mcraft.fun', 'https://proxy2.mcraft.fun', ''];
class JavaServerScreen extends FormScreen {
  constructor(game, parent) {
    super(game, '直连 Java 服务器', parent);
    this.pauses = false; this.titleY = 8; this.field = 'addr';
    this.addr = ''; this.ver = ''; this.proxy = JAVA_PROXIES[0];
    const n = sigMyName(game).replace(/\W/g, '').slice(0, 16);
    this.name = /^[A-Za-z0-9_]{3,16}$/.test(n) ? n : ('mcrafter' + Math.floor(Math.random() * 9000 + 100));
  }
  layout() {
    const u = this.game.ui, cx = u.w / 2;
    this.fields = {};
    this.addField('addr', cx - 160, 66, 320, '服务器地址（如 mc.example.com 或 mc.example.com:25565）', 100);
    this.addField('ver', cx - 160, 106, 320, '版本（留空自动识别；支持 1.8–1.21.5，如 1.21.4）', 10);
    this.addField('name', cx - 160, 146, 152, '游戏名（3–16 位字母数字下划线）', 16);
    this.addField('proxy', cx + 8, 146, 152, '代理（可留空让客户端自动选）', 100);
    this.widgets = [
      { x: cx - 160, y: 176, w: 152, h: 20, gold: true, label: '连接（新标签页）', tip: ['在新标签页打开 mcraft.fun 并预填地址，点其中的 Connect 进入服务器'], onClick: () => this.connect() },
      { x: cx + 8, y: 176, w: 152, h: 20, label: '换线路', tip: ['切换 WebSocket→TCP 中继线路：' + JAVA_PROXIES.map((p) => p || '自动').join(' / ')], onClick: () => this.nextProxy() },
      { x: cx - 100, y: u.h - 30, w: 200, h: 20, label: '返回', onClick: () => this.back() },
    ];
    this.focus(this.field);
  }
  nextProxy() { const i = JAVA_PROXIES.indexOf(this.proxy); this.proxy = JAVA_PROXIES[(i + 1) % JAVA_PROXIES.length]; this.say('线路：' + (this.proxy || '自动选择'), false); this.layout(); }
  submit() { this.connect(); }
  connect() {
    const addr = String(this.addr || '').trim().replace(/^https?:\/\//i, '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*(:\d{1,5})?$/.test(addr)) { this.say('填服务器地址，例如 mc.example.com 或 mc.example.com:25565', true); this.focus('addr'); return; }
    const name = String(this.name || '').trim();
    if (!/^\w{3,16}$/.test(name)) { this.say('游戏名要 3–16 位字母、数字或下划线（离线服务器用）', true); this.focus('name'); return; }
    const ver = String(this.ver || '').trim();
    if (ver && !/^\d+\.\d+(\.\d+)?$/.test(ver)) { this.say('版本格式如 1.21.4；不确定就留空自动识别', true); this.focus('ver'); return; }
    const proxy = String(this.proxy || '').trim();
    const url = new URL(JAVA_CLIENT);
    url.searchParams.set('ip', addr); if (ver) url.searchParams.set('version', ver); if (proxy) url.searchParams.set('proxy', proxy);
    url.searchParams.set('username', name); url.searchParams.set('name', 'OpusMC'); url.searchParams.set('lockConnect', 'true');
    let w = null; try { w = window.open(url.toString(), '_blank'); } catch (e) { }
    if (!w) { this.say('浏览器拦了新标签页：允许弹窗后再点「连接」', true); return; }
    this.say(`已在新标签页打开 ${addr}：点页面里的「Connect」进入（旧版本/离线服务器记得确认版本和代理）`, false); this.layout();
  }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2, nt = this.note; this.note = ''; this.drawFields(ui); this.note = nt;
    const L = ['用开源网页客户端 mcraft.fun（github: zardoy/minecraft-web-client，MIT）直连真正的 Java 版服务器，支持 1.8–1.21.5',
      '浏览器不能直接开 TCP：由「代理」把 WebSocket 转成 TCP 连到服务器。默认线路实测能通，连不上就点「换线路」或留空自动选'];
    L.forEach((t, i) => Font.center(c, fitText(t, ui.w - 8), cx, 22 + i * 11, i ? '#A0A0A0' : '#C0C0C0'));
  }
  onEsc() { this.back(); }
}

// 多人游戏（继续）：客人加入（自动信令）
async function sigJoinAuto(g, code, name, parent) {
  const title = parent instanceof TitleScreen ? parent : new TitleScreen(g);
  g.ui.open(new LoadingScreen(g, '正在通过公共信令连接房间 ' + code + '…'));
  const sock = new AutoSigGuestSocket(code);
  const G = new LocalGuest(g, code, name, sock);
  try { await G.join(); }
  catch (e) {
    try { sock.close(); } catch (e2) { }
    g.ui.open(new ConfirmScreen(g, '没能进入房间', String((e && e.message) || e), '返回', () => g.ui.open(new NetPlayScreen(g, title))));
  }
}

// 手动连接（客人）: paste the host's invite code
class ManualGuestScreen extends PasteScreen {
  constructor(game, parent) {
    super(game, '手动连接（我是客人）');
    this.parent = parent; this.pauses = false; this.titleY = 12;
    this.invite = ''; this.note = ''; this.noteColor = '#A0A0A0';
  }
  layout() {
    const u = this.game.ui, cx = u.w / 2;
    this.widgets = [
      { x: cx - 160, y: 100, w: 154, h: 20, label: '粘贴连接码（Ctrl+V）', gold: true, onClick: () => this.paste() },
      { x: cx + 6, y: 100, w: 154, h: 20, label: '连接', enabled: !!this.invite, onClick: () => this.submit() },
      { x: cx - 100, y: u.h - 30, w: 200, h: 20, label: '返回', onClick: () => this.back() },
    ];
  }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2;
    Font.center(c, fitText('把房主发给你的整段「邀请码」复制下来，回到这里按 Ctrl+V', ui.w - 8), cx, 40, '#E0E0E0');
    Font.center(c, fitText('不用任何服务器：你俩在聊天软件里互发两段文字就能连上', ui.w - 8), cx, 54, '#A0A0A0');
    const box = this.invite ? `已粘贴：${this.invite.length} 个字符` : '还没有粘贴（点按钮读剪贴板，或直接按 Ctrl+V）';
    Font.center(c, fitText(box, ui.w - 8), cx, 74, this.invite ? '#80FF80' : '#FFD24A');
    if (this.invite) Font.center(c, fitText('开头：' + this.invite.slice(0, 28) + '…（整段都要）', ui.w - 12), cx, 86, '#909090');
    if (this.note) Font.center(c, fitText(this.note, ui.w - 8), cx, ui.h - 52, this.noteColor);
  }
  say(t, bad) { this.note = t; this.noteColor = bad ? '#FF6060' : '#A0A0A0'; }
  async paste() { const t = await sigClipboardText(); if (t && t.trim()) this.onPaste(t); else this.say('浏览器不让直接读剪贴板：请直接按 Ctrl+V 粘贴', true); }
  onPaste(s) { const t = String(s || '').trim(); if (!t) return; this.invite = t; this.say(`已粘贴 ${t.length} 个字符，点「连接」`, false); this.layout(); }
  async submit() {
    const g = this.game;
    let inv; try { inv = await sigDecode(this.invite); } catch (e) { this.say(e.message, true); return; }
    if (inv.r !== 'h' || typeof inv.id !== 'string' || !inv.sig.some((d) => d && d.sdp && d.sdp.type === 'offer')) { this.say('这段看起来是「应答码」：这里要粘贴房主发来的「邀请码」', true); return; }
    sigJoinManual(g, inv, this.parent);
  }
  back() { this.game.ui.open(this.parent || new NetPlayScreen(this.game, null)); }
  onEsc() { this.back(); }
}

function sigJoinManual(g, inv, parent) {
  const name = sigMyName(g), sock = new ManualGuestSocket(inv, name);
  const scr = new ManualReplyScreen(g, parent, sock);
  g.ui.hideInput();
  g.ui.open(scr);
  const G = new LocalGuest(g, inv.id, name, sock);
  scr.G = G;
  G.join().catch((e) => {
    try { sock.close(); } catch (e2) { }
    if (g.ui.screen === scr) g.ui.open(new ConfirmScreen(g, '没能连上房主', String((e && e.message) || e), '返回', () => g.ui.open(new ManualGuestScreen(g, parent))));
  });
}

// 手动连接（客人）: the answer code to send back
class ManualReplyScreen extends MenuScreen {
  constructor(game, parent, sock) {
    super(game, '把应答码发给房主');
    this.parent = parent; this.sock = sock; this.pauses = false; this.titleY = 12;
    this.note = ''; this.noteColor = '#80FF80'; this.G = null;
    sock.onReply = () => { if (this.game.ui.screen === this) this.layout(); };
  }
  layout() {
    const u = this.game.ui, cx = u.w / 2, ready = !!this.sock.reply;
    this.widgets = [
      { x: cx - 160, y: 102, w: 154, h: 20, gold: true, label: ready ? '复制应答码' : '正在生成应答码…', enabled: ready, onClick: () => this.copy() },
      { x: cx + 6, y: 102, w: 154, h: 20, label: '取消', onClick: () => this.cancel() },
      { x: cx - 100, y: u.h - 30, w: 200, h: 20, label: '返回', onClick: () => this.cancel() },
    ];
  }
  async copy() {
    const ok = await copyText(this.sock.reply);
    this.note = ok ? '应答码已复制：发给房主，等房主粘贴并点「连接」后你就会自动进入世界' : '复制失败：请把窗口里的内容手动复制下来';
    this.noteColor = ok ? '#80FF80' : '#FF6060';
    this.layout();
  }
  cancel() { if (this.G) try { this.G.leave(); } catch (e) { } this.game.ui.open(this.parent || new NetPlayScreen(this.game, null)); }
  onEsc() { this.cancel(); }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2, r = this.sock.reply;
    const L = ['不需要任何服务器：把两段文字互相发过去就行', '① 点「复制应答码」→ ② 发给房主（QQ / 微信都行）→ ③ 等房主粘贴并点「连接」后自动进入世界'];
    if (!r) { Font.center(c, fitText('正在收集网络地址、生成应答码…（一般几秒钟）', ui.w - 8), cx, 62, '#FFD24A'); }
    else {
      Font.center(c, fitText(`应答码已生成（${r.length} 个字符）`, ui.w - 8), cx, 56, '#80FF80');
      Font.center(c, fitText(L[1], ui.w - 8), cx, 70, '#E0E0E0');
      Font.center(c, fitText('开头：' + r.slice(0, 28) + '…（整段都要发，不能截断）', ui.w - 12), cx, 82, '#909090');
    }
    if (this.note) Font.center(c, fitText(this.note, ui.w - 8), cx, ui.h - 52, this.noteColor);
  }
}

// 中继设置（TURN，可选）：对称型 NAT 直连打洞失败时走中继；只存本机浏览器，开房时随信令/邀请码带给客人
class TurnSetupScreen extends FormScreen {
  constructor(game, parent) {
    super(game, '中继设置', parent);
    this.pauses = false; this.titleY = 6;
    const t = sigTurnCfg() || {};
    this.url = t.url || ''; this.user = t.user || ''; this.pass = t.pass || ''; this.field = 'url';
  }
  layout() {
    const u = this.game.ui, cx = u.w / 2;
    this.fields = {};
    this.addField('url', cx - 160, 62, 320, 'TURN 地址（多个用空格隔开，如 turn:host:3478?transport=udp）', 200);
    this.addField('user', cx - 160, 104, 320, 'TURN 用户名', 64);
    this.addField('pass', cx - 160, 146, 320, 'TURN 密码 / 凭证', 64);
    this.widgets = [
      { x: cx - 160, y: 178, w: 98, h: 20, gold: true, label: '保存', onClick: () => this.save() },
      { x: cx - 58, y: 178, w: 98, h: 20, label: '清除', onClick: () => { try { localStorage.removeItem(SIG_TURN_KEY); } catch (e) { } this.url = ''; this.user = ''; this.pass = ''; this.say('已清除：只用 STUN 打洞', false); this.layout(); } },
      { x: cx - 100, y: u.h - 30, w: 200, h: 20, label: '返回', onClick: () => this.back() },
    ];
    this.focus(this.field);
  }
  save() {
    const url = String(this.url || '').trim();
    if (url && !/^(turn|turns):/i.test(url)) { this.say('地址要以 turn: 或 turns: 开头', true); this.focus('url'); return; }
    try {
      if (url) localStorage.setItem(SIG_TURN_KEY, JSON.stringify({ url, user: String(this.user || '').trim(), pass: String(this.pass || '').trim() }));
      else localStorage.removeItem(SIG_TURN_KEY);
      this.say(url ? '已保存：开房间和加入时会带上中继' : '已清除：只用 STUN 打洞', false);
    } catch (e) { this.say('这个浏览器不让保存设置', true); }
  }
  submit() { this.save(); }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2, nt = this.note; this.note = ''; this.drawFields(ui); this.note = nt;
    const L = ['双方都是对称型 NAT 时打洞会失败：这里填一个 TURN 中继（Cloudflare Realtime TURN 免费每月 1TB，或 ExpressTURN / Metered 等）',
      '只存在这台电脑的浏览器里；你开房后自动随信令 / 邀请码发给朋友，客人不用填'];
    L.forEach((t, i) => Font.center(c, fitText(t, ui.w - 8), cx, 20 + i * 11, i ? '#909090' : '#A0A0A0'));
  }
  onEsc() { this.back(); }
}

// 开房间（暂停菜单，房主）
class NetHostSetupScreen extends FormScreen {
  constructor(game, parent) { super(game, '开房间', parent); this.pauses = false; this.titleY = 12; this.busy = false; this.code = sigMakeCode(8); this.field = 'code'; }
  layout() {
    const u = this.game.ui, cx = u.w / 2;
    this.fields = {};
    this.addField('code', cx - 152, 50, 148, '房间邀请码（6–12 位字母或数字）', 12, sigCodeOnly);
    this.widgets = [
      { x: cx + 4, y: 50, w: 148, h: 20, label: '随机换一个', onClick: () => { this.code = sigMakeCode(8); this.layout(); } },
      { x: cx - 152, y: 70, w: 148, h: 18, label: () => '中继设置（' + (sigTurnCfg() ? '已配置' : '未配置') + '）', tip: ['对称型 NAT 直连失败时用的 TURN 中继（可选）', '填好后开房会自动带给朋友，客人不用填'], onClick: () => { this.game.ui.hideInput(); this.game.ui.open(new TurnSetupScreen(this.game, this)); } },
      { x: cx - 152, y: 94, w: 148, h: 20, gold: true, label: () => (this.busy ? '请稍候…' : '自动信令开房间'), enabled: !this.busy, tip: ['朋友输入上面的邀请码就能加入：借公共消息通道牵线，游戏数据点对点直连'], onClick: () => this.start(false) },
      { x: cx + 4, y: 94, w: 148, h: 20, label: '手动连接码开房间', enabled: !this.busy, tip: ['不依赖任何第三方服务：生成连接码发给朋友，朋友回一段应答码', '自动方式连不上时用它'], onClick: () => this.start(true) },
      { x: cx - 100, y: u.h - 30, w: 200, h: 20, label: '返回', onClick: () => this.back() },
    ];
    this.focus(this.field);
  }
  async start(manual) {
    if (this.busy) return;
    const g = this.game, code = sigCodeOnly(this.code);
    if (!/^[A-Z0-9]{6,12}$/.test(code)) { this.say('邀请码要 6–12 位英文字母或数字', true); return; }
    this.busy = true; this.say(manual ? '正在准备手动连接…' : '正在连接公共信令…', false); this.layout();
    const sock = manual ? new ManualHostSocket() : new AutoSigHostSocket(code, () => ({ name: (g.worldMeta && g.worldMeta.name) || '世界', host: sigMyName(g), mode: g.mode }));
    const h = new LocalHost(g, code, sock);
    try {
      await h.open();
      g.p2pHost = h; g.ui.hideInput();
      if (manual) g.ui.open(new ManualHostScreen(g, this.parent, sock));
      else { g.ui.close(); g.ui.message(`房间已开好：邀请码 ${code}（暂停菜单 →「房间…」可以复制邀请、看谁进来了；已开启挂房保活：屏幕常亮、信令掉线自动重连）`, '#55FF55'); }
    } catch (e) { this.busy = false; this.say(String((e && e.message) || e), true); if (g.ui.screen === this) this.layout(); }
  }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2, nt = this.note; this.note = ''; this.drawFields(ui); this.note = nt;
    const L = ['整个世界在你的电脑上运行，最多 4 人（含你）；自动开房会保持屏幕常亮、信令掉线自动重连（挂房模式）',
      '挂房时请让这个页面保持在前台（最小化或切走标签页，游戏循环会停，朋友会卡住）；关掉页面朋友才会掉线',
      '自动信令：朋友输入邀请码直接进（借公共消息通道牵线，不经过它传游戏数据）；连不上时在「中继设置」填 TURN'];
    L.forEach((t, i) => Font.center(c, fitText(t, ui.w - 8), cx, 128 + i * 12, i === 0 ? '#FFD24A' : '#A0A0A0'));
    if (this.note) Font.center(c, fitText(this.note, ui.w - 8), cx, ui.h - 52, this.noteColor);
  }
  onEsc() { this.back(); }
}

// 手动开房间（房主）
class ManualHostScreen extends PasteScreen {
  constructor(game, parent, sock) {
    super(game, '手动开房间');
    this.parent = parent; this.sock = sock; this.pauses = false; this.titleY = 12;
    this.inv = null; this.curCode = ''; this.reply = ''; this.note = ''; this.noteColor = '#A0A0A0'; this.busy = false; this.lastName = '';
  }
  get H() { return this.game.p2pHost; }
  layout() {
    const u = this.game.ui, cx = u.w / 2, B = this.busy;
    this.widgets = [
      { x: cx - 160, y: 108, w: 154, h: 20, gold: true, label: () => (B ? '请稍候…' : '① 生成邀请码'), enabled: !B, tip: ['为一位朋友生成一段邀请码（每个朋友各生成一段）'], onClick: () => this.makeInvite() },
      { x: cx + 6, y: 108, w: 154, h: 20, label: '② 复制邀请码', enabled: !!this.curCode, onClick: () => this.copyCode() },
      { x: cx - 160, y: 146, w: 154, h: 20, label: '③ 粘贴应答码（Ctrl+V）', onClick: () => this.paste() },
      { x: cx + 6, y: 146, w: 154, h: 20, gold: true, label: '④ 连接', enabled: !!this.reply, onClick: () => this.accept() },
      { x: cx - 100, y: u.h - 30, w: 98, h: 20, label: '回到游戏', onClick: () => this.game.ui.close() },
      { x: cx + 2, y: u.h - 30, w: 98, h: 20, label: '返回', onClick: () => this.game.ui.open(this.parent) },
    ];
  }
  say(t, bad) { this.note = t; this.noteColor = bad ? '#FF6060' : '#A0A0A0'; }
  async paste() { const t = await sigClipboardText(); if (t && t.trim()) this.onPaste(t); else this.say('浏览器不让直接读剪贴板：请直接按 Ctrl+V 粘贴朋友的应答码', true); }
  onPaste(s) {
    const t = String(s || '').trim(); if (!t) return;
    if (!this.inv) { this.say('先生成邀请码发给朋友，再把朋友回给你的应答码粘贴到这里', true); return; }
    this.reply = t; this.say(`已粘贴应答码（${t.length} 个字符），点「④ 连接」`, false); this.layout();
  }
  async makeInvite() {
    if (this.busy) return;
    this.busy = true; this.say('正在收集网络地址、生成邀请码…', false); this.layout();
    const inv = this.sock.invite(); this.inv = inv;
    try {
      const code = await this.sock.inviteCode(inv);
      this.curCode = code; this.reply = '';
      const ok = await copyText(code);
      this.say(ok ? `邀请码已生成并复制（${code.length} 个字符）：发给朋友 → 朋友用「多人游戏 → 手动连接码加入」粘贴 → 把应答码发回给你` : `邀请码已生成（${code.length} 个字符）：点「② 复制邀请码」发给朋友`, false);
    } catch (e) { this.say('生成失败：' + String((e && e.message) || e), true); }
    this.busy = false; if (this.game.ui.screen === this) this.layout();
  }
  async copyCode() { if (!this.curCode) return; const ok = await copyText(this.curCode); this.say(ok ? '邀请码已复制，发给朋友吧' : '复制失败', !ok); this.layout(); }
  async accept() {
    if (this.busy || !this.reply) return;
    this.busy = true; this.say('正在处理应答码…', false); this.layout();
    try {
      const inv = await this.sock.acceptReply(this.reply);
      this.inv = inv; this.lastName = inv.replyName || '朋友'; this.reply = ''; this.curCode = '';
      this.say(`已收到 ${this.lastName} 的应答，正在打通连接…对方进来后这里会显示已加入`, false);
    } catch (e) { this.say(String((e && e.message) || e), true); }
    this.busy = false; if (this.game.ui.screen === this) this.layout();
  }
  drawExtra(ui) {
    const c = ui.ctx, cx = ui.w / 2, H = this.H, joined = H ? [...H.peers.values()].filter((p) => p.joined) : [];
    Font.center(c, fitText('不需要任何服务器：你和朋友在聊天软件里互发两段文字，游戏数据点对点直连', ui.w - 8), cx, 30, '#A0A0A0');
    Font.center(c, fitText('① 生成邀请码 → ② 复制发给朋友 → 朋友「多人游戏 → 手动连接码加入」粘贴后得到应答码', ui.w - 8), cx, 44, '#E0E0E0');
    Font.center(c, fitText('朋友把应答码发回给你 → ③ 回到这里按 Ctrl+V → ④ 连接', ui.w - 8), cx, 56, '#E0E0E0');
    Font.draw(c, fitText('邀请码：' + (this.curCode ? `已生成（${this.curCode.length} 个字符），点「② 复制邀请码」` : '还没有生成'), ui.w - 24), cx - 160, 76, this.curCode ? '#80FF80' : '#FFD24A');
    Font.draw(c, fitText('应答码：' + (this.reply ? `已粘贴（${this.reply.length} 个字符），点「④ 连接」` : '还没有粘贴'), ui.w - 24), cx - 160, 90, this.reply ? '#80FF80' : '#FFD24A');
    Font.draw(c, fitText(`在场：${joined.length ? joined.map((p) => p.name).join('、') : '还没有人'}（${joined.length + 1} / ${P2P_MAX} 人）`, ui.w - 24), cx - 160, 130, '#A0A0A0');
    if (this.lastName && !joined.length) Font.draw(c, fitText('正在等 ' + this.lastName + ' 连进来…', ui.w - 24), cx - 160, 172, '#A0A0A0');
    if (this.note) Font.center(c, fitText(this.note, ui.w - 8), cx, ui.h - 52, this.noteColor);
  }
  onEsc() { this.game.ui.open(this.parent); }
}
