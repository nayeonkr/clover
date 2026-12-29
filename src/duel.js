// 친구 대전: 방장 브라우저가 심판을 보고, 나머지는 방장에게 직접 연결한다(PeerJS).
// 서버는 처음에 서로를 찾을 때만 쓰고, 게임 중 주고받는 내용은 브라우저끼리 오간다
import { Peer } from 'peerjs';

// ---------- 대전 규칙은 여기서 ----------
export const GOAL = 5;         // 먼저 이만큼 점수를 내면 승리
export const LIMIT = 45;       // 한 라운드 제한 시간(초)
export const FREEZE = 2;       // 세잎을 누르면 멈추는 시간(초)
const MAX = 6;                 // 한 방 최대 인원
const cloversAt = r => 130 + r * 15;
const coverAt = r => r < 4 ? 1 : 2;

const PREFIX = 'find-clover-kr2-';   // 주고받는 내용이 바뀌면 숫자를 올려 예전 버전과 섞이지 않게 한다
const GRACE = 450;             // 첫 신고 뒤 더 빨랐던 사람의 신고가 늦게 올 수 있어 기다리는 시간(ms)
const QUIET = 12000;           // 게임 중 이만큼 소식이 없으면 나간 것으로 본다(ms)

export const cleanName = v => String(v ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 8) || '친구';
const num = (v, a, b) => Math.max(a, Math.min(b, Number.isFinite(v) ? v : a));

export class Duel {
  code = ''; isHost = false; me = null; players = []; playing = false;
  #peer; #conn; #guests = new Map(); #timers = new Set(); #beat; #seen = 0; #closed = false;
  #round = 0; #open = false; #claims = [];

  // on: { room, go, win, none, end, fail } 화면 쪽에서 받을 소식
  constructor(on) { this.on = on; }

  #later(ms, fn) {
    const id = setTimeout(() => { this.#timers.delete(id); fn(); }, ms);
    this.#timers.add(id);
    return id;
  }
  #clearTimers() { this.#timers.forEach(clearTimeout); this.#timers.clear(); }
  #fail(text) { if (!this.#closed) { this.leave(); this.on.fail(text); } }

  leave() {
    this.#closed = true;
    this.#clearTimers(); clearInterval(this.#beat);
    removeEventListener('pagehide', this.#bye);
    document.removeEventListener('visibilitychange', this.#wake);
    for (const c of this.#guests.values()) c.close();
    this.#conn?.close();
    this.#peer?.destroy();
  }
  #bye = () => this.leave();
  // 메신저로 코드를 보내고 돌아오면 끊긴 연결을 다시 잇는다
  #wake = () => { if (!document.hidden) this.#reconnect(); };
  #reconnect() {
    const p = this.#peer;
    if (!this.#closed && p?.disconnected && !p.destroyed) try { p.reconnect(); } catch {}
  }

  #watch() {
    addEventListener('pagehide', this.#bye);
    document.addEventListener('visibilitychange', this.#wake);
    let last = Date.now();
    this.#beat = setInterval(() => {
      const now = Date.now(), slept = now - last > 5000;
      last = now;
      if (this.isHost) {
        for (const [id, c] of [...this.#guests]) {
          if (slept) c.seen = now;       // 내 화면이 꺼져 있었던 것이니 상대 탓이 아니다
          if (this.playing && now - c.seen > QUIET) { c.close(); this.#gone(id); }
          else if (c.open) c.send({ t: 'ping' });
        }
      } else if (this.#conn?.open) {
        if (slept) this.#seen = now;
        if (this.playing && now - this.#seen > QUIET) this.#fail('방장과 연결이 끊겼어요.');
        else this.#conn.send({ t: 'ping' });
      }
    }, 2000);
  }

  // ---------- 방장 ----------
  host(name, area, tries = 6) {
    this.isHost = true;
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const peer = this.#peer = new Peer(PREFIX + code);
    const slow = this.#later(15000, () => this.#fail('방을 만들지 못했어요. 인터넷 연결을 확인해 주세요.'));
    peer.on('open', () => {
      if (this.code || this.#closed) return;      // 다시 이어진 경우
      clearTimeout(slow);
      this.code = code; this.me = 'host';
      this.players = [{ id: 'host', name: cleanName(name), ...area, score: 0 }];
      this.#watch(); this.#room();
    });
    peer.on('connection', c => this.#greet(c));
    peer.on('disconnected', () => { if (this.code) this.#later(1500, () => this.#reconnect()); });
    peer.on('error', e => {
      if (this.code || this.#closed) return;       // 방이 열린 뒤의 오류는 다시 잇기로 처리한다
      clearTimeout(slow);
      if (e.type === 'unavailable-id' && tries > 1) { peer.destroy(); this.host(name, area, tries - 1); }
      else this.#fail('방을 만들지 못했어요. 인터넷 연결을 확인해 주세요.');
    });
  }

  #greet(c) {
    c.seen = Date.now();
    c.on('data', m => {
      c.seen = Date.now();
      if (m?.t === 'hi' && !this.#guests.has(c.peer)) {
        const no = this.playing ? '이미 게임 중인 방이에요. 끝나면 다시 들어와 주세요.'
          : this.players.length >= MAX ? `방이 꽉 찼어요. 최대 ${MAX}명이에요.` : '';
        if (no) { c.send({ t: 'no', text: no }); setTimeout(() => c.close(), 800); return; }
        this.#guests.set(c.peer, c);
        this.players.push({ id: c.peer, name: cleanName(m.name), w: num(m.w, 200, 4000), h: num(m.h, 200, 4000), score: 0 });
        this.#room();
      } else if (m?.t === 'claim' && this.#guests.has(c.peer)) this.#claim(c.peer, m);
    });
    c.on('close', () => { if (this.#guests.get(c.peer) === c) this.#gone(c.peer); });
    c.on('error', () => {});
  }

  #gone(id) {
    if (this.#closed || !this.#guests.delete(id)) return;
    this.players = this.players.filter(p => p.id !== id);
    this.#claims = this.#claims.filter(c => c.id !== id);
    if (this.playing && this.players.length < 2) this.#finish(); else this.#room();
  }

  #list() { return this.players.map(({ id, name, score }) => ({ id, name, score })); }
  // 방장 자신도 손님과 똑같은 소식을 받는다
  #tell(m) {
    m.players = this.#list();
    for (const [id, c] of this.#guests) if (c.open) c.send({ ...m, me: id });
    this.#hear({ ...m, me: 'host' });
  }
  #room() { this.#tell({ t: 'room' }); }

  start() {
    if (!this.isHost || this.playing || this.players.length < 2) return;
    this.playing = true; this.#round = 0;
    for (const p of this.players) p.score = 0;
    this.#next(3000);
  }
  #next(wait) {
    const r = ++this.#round;
    this.#claims = []; this.#open = true;
    // 가장 좁고 긴 화면에 맞춘 풀밭 하나를 모두가 똑같이 본다. 다른 화면에서는 비율 그대로 키워 가운데에 놓인다
    const ratio = Math.min(...this.players.map(p => p.w / p.h));
    const w = Math.round(Math.min(...this.players.map(p => Math.min(p.w, p.h * ratio)))), h = Math.round(w / ratio);
    const count = Math.floor(Math.min(cloversAt(r), w * h / 32 ** 2));
    this.#tell({ t: 'go', r, wait, count, cover: coverAt(r), w, h,
      seed: Math.floor(Math.random() * 2 ** 31), u: Math.random(), v: Math.random() });
    this.#later(wait + LIMIT * 1000 + 1500, () => {
      if (this.#open && r === this.#round && !this.#claims.length) this.#close({ t: 'none', r });
    });
  }
  #claim(id, { r, ms }) {
    if (!this.#open || r !== this.#round || !Number.isFinite(ms) || this.#claims.some(c => c.id === id)) return;
    this.#claims.push({ id, ms: num(ms, 0, LIMIT * 1000) });
    if (this.#claims.length === 1) this.#later(GRACE, () => {
      const best = this.#claims.sort((a, b) => a.ms - b.ms)[0];
      const p = best && this.players.find(p => p.id === best.id);
      if (!p) return this.#close({ t: 'none', r });
      p.score++;
      this.#close({ t: 'win', r, id: p.id, ms: best.ms });
    });
  }
  #close(m) {
    if (!this.playing) return;
    this.#open = false; this.#clearTimers();
    this.#tell(m);
    this.#later(2800, () => this.players.some(p => p.score >= GOAL) ? this.#finish() : this.#next(1500));
  }
  #finish() {
    this.#open = false; this.#clearTimers(); this.playing = false;
    this.#tell({ t: 'end' });
  }

  // ---------- 손님 ----------
  join(code, name, area) {
    const peer = this.#peer = new Peer();
    const slow = this.#later(15000, () => this.#fail('연결이 안 돼요. 친구와 같은 와이파이를 쓰면 잘 돼요.'));
    peer.on('open', () => {
      if (this.#conn || this.#closed) return;
      const c = this.#conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      c.on('open', () => { this.#seen = Date.now(); c.send({ t: 'hi', name: cleanName(name), ...area }); this.#watch(); });
      c.on('data', m => {
        this.#seen = Date.now();
        if (m?.t === 'no') return this.#fail(String(m.text).slice(0, 60));
        if (m?.t === 'room') { clearTimeout(slow); this.code = code; }
        this.#hear(m);
      });
      c.on('close', () => this.#fail('방장이 나가서 방이 닫혔어요.'));
    });
    peer.on('error', e => {
      if (this.code) return;
      this.#fail(e.type === 'peer-unavailable' ? '그런 방이 없어요. 코드를 다시 확인해 주세요.'
        : '연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
    });
  }

  // ---------- 모두 ----------
  #hear(m) {
    if (this.#closed || !['room', 'go', 'win', 'none', 'end'].includes(m?.t) || !Array.isArray(m.players)) return;
    this.me = m.me;
    if (!this.isHost) {
      this.players = m.players.slice(0, MAX).map(p => ({ id: p.id, name: cleanName(p.name), score: num(p.score, 0, 99) }));
      if (m.t === 'go') this.playing = true;
      if (m.t === 'end') this.playing = false;
    }
    this.on[m.t](m);
  }
  claim(r, ms) {
    if (this.isHost) this.#claim('host', { r, ms });
    else if (this.#conn?.open) this.#conn.send({ t: 'claim', r, ms });
  }
  nameOf(id) { return this.players.find(p => p.id === id)?.name ?? '친구'; }
}
