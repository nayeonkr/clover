import { renderSVG } from 'uqr';
import { Field } from './field.js';
import { Duel, GOAL, LIMIT, FREEZE, cleanName } from './duel.js';
import { copy, linkTo } from './invite.js';
import * as rank from './rank.js';

// ---------- 난이도 조절은 여기서 ----------
const TIME = 100;        // 제한 시간(초)
const LAST_STAGE = 50;   // 화면을 이만큼 깨면 완주
// 시간은 TIME초로 시작해 줄기만 한다. 찾아도 늘지 않는다
// miss: 틀렸을 때 깎이는 시간, clovers: 화면별 맨 위층 클로버 수
// levels: 단계별 난이도. from번째 화면부터 적용된다
//   cover: 네잎을 살짝 가리는 옆 클로버 수(최대). sure면 항상 그 수만큼 가린다
const MODES = {
  normal: {
    miss: 3,
    // 20번째까지 늘고, 29번째까지 그대로, 30번째부터 조금씩만 는다
    clovers: stage => 140 + Math.min(stage, 20) * 5 + Math.max(0, stage - 29) * 3,
    bestKey: 'clover-best-3d', logKey: 'clover-log-3d',
    levels: [
      { from: 1,  cover: 0 },
      { from: 4,  cover: 1 },
      { from: 13, cover: 2 },
      { from: 30, cover: 1, sure: true },
      { from: 42, cover: 2, sure: true },
    ],
  },
  hard: {
    miss: 5, clovers: stage => 260 + stage * 6,
    bestKey: 'clover-best-3d-hard', logKey: 'clover-log-3d-hard',
    levels: [
      { from: 1,  cover: 2, sure: true },
      { from: 11, cover: 3, sure: true },
    ],
  },
};
// 찾은 개수로 정하는 칭호. 어려움은 절반만 찾아도 같은 칭호를 받고, 맨 위 칭호는 완주해야 받는다
const TITLES = [[45, '클로버 도사'], [40, '클로버 마스터'], [35, '네잎 감별사'], [30, '클로버 박사'], [24, '행운의 달인'],
  [16, '클로버 사냥꾼'], [10, '매의 눈'], [5, '풀밭 탐험가'], [0, '새싹 탐험가']];
const titleOf = n => n >= LAST_STAGE ? '네잎클로버의 신' : TITLES.find(([from]) => n * (mode === MODES.hard ? 2 : 1) >= from)[1];
let mode = MODES.normal;
const modeName = () => mode === MODES.hard ? 'hard' : 'normal';
const levelAt   = stage => mode.levels.findLast(l => stage >= l.from) ?? mode.levels[0];
const cloversAt = stage => mode.clovers(stage);
// 클로버 사이 최소 간격(px). 작은 폰에서도 11번째 화면부터 조금씩 더 촘촘해진다
const gapAt = stage => 32 - 4 * Math.max(0, Math.min(1, (stage - 10) / 40));

const $ = id => document.getElementById(id);
const field = $('field'), fx = $('fx');
const f = fx.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let W, H, dpr;           // 풀밭 크기. 대전이 아니면 화면 크기와 같다
let screenW, screenH, view = { x: 0, y: 0, k: 1 };   // 화면 크기, 풀밭이 화면에 놓인 자리와 배율
let state = 'menu';      // menu | play | found | over, 대전은 wait(카운트다운) | sent(판정 기다림)도 쓴다
let stage = 0, found = 0, time = TIME, lastTick = -1;
let effects = [], after = null;
let spent = 0, finds = [];   // 이번 화면에서 쓴 시간, 찾는 데 걸린 시간들
let duel = null, round = null;   // 대전 중인 방과 지금 라운드

let scene;                               // 클로버 밭

function resize() {
  screenW = W = innerWidth; screenH = H = innerHeight; dpr = Math.min(devicePixelRatio || 1, 2);
  fx.width = W * dpr; fx.height = H * dpr;
  fx.style.width = W + 'px'; fx.style.height = H + 'px';
  let top = $('hud').getBoundingClientRect().bottom;
  view = { x: 0, y: 0, k: 1 };
  if (round) {           // 버튼 아래 남는 자리에 모두 같은 풀밭을 꽉 차게 놓는다
    top += 8; W = round.w; H = round.h;
    const k = Math.min(screenW / W, (screenH - top) / H);
    view = { x: (screenW - W * k) / 2, y: top + (screenH - top - H * k) / 2, k };
  }
  scene.resize(W, H, view);
  if (round) scene.build(round.count, state !== 'wait', 0, { cover: round.cover, sure: true, spot: round });
  else scene.build(cloversAt(stage), state !== 'menu', top, { ...levelAt(stage), gap: gapAt(stage) });
}
let resizeJob;
addEventListener('resize', () => {
  clearTimeout(resizeJob);
  resizeJob = setTimeout(() => {
    // 모바일 주소창이 접히는 정도의 변화는 무시
    if (innerWidth === screenW && Math.abs(innerHeight - screenH) < 120) return;
    if (state === 'over' && !$('panel').hidden) { state = 'menu'; effects = []; }
    if (state === 'play' || state === 'menu' || state === 'wait') resize();
  }, 150);
});

// ---------- 소리 ----------
let audio, muted = false;
function beep(notes, type = 'triangle', vol = .12) {
  if (muted) return;
  try {
    audio ??= new AudioContext();
    audio.resume();
    notes.forEach((hz, i) => {
      const o = audio.createOscillator(), v = audio.createGain(), t = audio.currentTime + i * .08;
      o.type = type; o.frequency.value = hz;
      v.gain.setValueAtTime(vol, t);
      v.gain.exponentialRampToValueAtTime(.001, t + .22);
      o.connect(v).connect(audio.destination);
      o.start(t); o.stop(t + .24);
    });
  } catch {}
}

// ---------- 진행 ----------
const store = {
  get best() { try { return +localStorage.getItem(mode.bestKey) || 0; } catch { return 0; } },
  set best(v) { try { localStorage.setItem(mode.bestKey, v); } catch {} }
};
// 판마다 { n: 찾은 개수, at: 끝난 시각 }을 최신순으로 쌓는다
const LOG_MAX = 1000;
let runs = [];
function loadRuns() {
  runs = [];
  try {
    const saved = JSON.parse(localStorage.getItem(mode.logKey));
    if (Array.isArray(saved)) runs = saved.filter(r => Number.isFinite(r?.n) && Number.isFinite(r?.at));
  } catch {}
}
function saveRun() {
  loadRuns();
  runs = [{ n: found, at: Date.now() }, ...runs].slice(0, LOG_MAX);
  try { localStorage.setItem(mode.logKey, JSON.stringify(runs)); } catch {}
  const record = found > store.best;
  if (record) store.best = found;
  rank.report(modeName(), found);
  return record;
}
const when = new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const TOP = 5;           // 화면에 보여줄 최고 기록 수
function showRecords() {
  loadRuns();
  const list = runs.filter(r => r.n);
  // 판별 기록을 쌓기 전에 세운 최고 기록은 날짜가 없다
  if (store.best > Math.max(0, ...list.map(r => r.n))) list.push({ n: store.best });
  list.sort((a, b) => b.n - a.n);   // 같은 개수면 최근 기록이 위
  $('log').hidden = !list.length;
  $('runs').replaceChildren(...list.slice(0, TOP).map((r, i) => {
    const li = document.createElement('li');
    li.className = i ? '' : 'top';
    for (const text of [`${i + 1}위`, r.at ? when.format(r.at) : '예전 기록', `${r.n}개`]) {
      li.append(Object.assign(document.createElement('span'), { textContent: text }));
    }
    return li;
  }));
}

function hud() {
  $('score').textContent = round ? `${round.r}라운드` : `찾은 개수 ${found}개`;
  $('sec').textContent = Math.ceil(time);
  $('fill').style.transform = `scaleX(${clamp(time / (round ? LIMIT : TIME), 0, 1)})`;
  $('timer').classList.toggle('low', time <= 10);
}

function start() {
  after = null;          // 다시 시작하면 예약된 다음 화면·결과 화면은 취소
  stage = 0; found = 0; time = TIME; lastTick = -1; finds = [];
  $('panel').hidden = true; $('hud').hidden = false;
  nextStage();
  beep([523, 659]);
}
// 하던 판에서 찾은 게 있으면 기록에 남긴다. 끝난 판은 gameOver에서 이미 남겼다
function keepRun() { if (state !== 'over' && found) saveRun(); }
function restart() { keepRun(); start(); }
const MENU = { title: $('title').textContent, desc: $('desc').textContent, start: $('start').textContent };
function goHome() {
  if (duel) { leaveDuel(); openLobby(); return; }
  keepRun();
  state = 'menu'; stage = 0; found = 0; after = null; effects = [];
  for (const id in MENU) $(id).textContent = MENU[id];
  rank.hideResult(); $('stats').hidden = true;
  $('hud').hidden = true; $('panel').hidden = false;
  resize(); showRecords();
  $('start').focus({ preventScroll: true });
}
function nextStage() {
  stage++; state = 'play'; effects = []; spent = 0;
  // 플레이 밖에서 창 크기가 바뀌었을 수 있으니 캔버스부터 맞춘다
  resize(); hud();
}
function later(sec, fn) { after = { t: sec, fn }; }

function hit(x, y) {
  const at = scene.luckyAt();
  return Math.hypot(x - at.x, y - at.y) < Math.max(scene.R * at.k * .95, 20);
}
// 네잎이 떠오르며 글자가 뜬다
function lift(text) {
  const at = scene.luckyAt();
  effects = [{ kind: 'lift', t: 0, life: 1.5 },
    { kind: 'text', t: 0, life: 1.4, x: at.x, y: at.y - scene.R * 2.8, text, color: '#ffd84a' }];
}
function tap(x, y) {
  if (state !== 'play') return;
  if (round) return duelTap(x, y);
  if (hit(x, y)) {
    state = 'found'; found++;
    finds.push(spent);
    lift('찾았다!');
    beep([659, 784, 988, 1319]);
    later(1.45, stage < LAST_STAGE ? nextStage : win);
  } else {
    time = Math.max(0, time - mode.miss);
    effects.push({ kind: 'text', t: 0, life: .9, x, y: y - 18, text: `세잎이에요 -${mode.miss}초`, color: '#ffb092' });
    beep([196, 147], 'square', .05);
  }
  hud();
}

function gameOver() {
  state = 'over'; time = 0; hud();
  const record = saveRun();
  effects = [{ kind: 'reveal', t: 0, life: 1e9 }];
  beep([392, 330, 262]);
  later(2, () => showResult(
    found ? `${found}개 찾았어요` : '아쉬워요',
    record ? '최고 기록을 새로 세웠어요!'
      : found ? '조금만 더 하면 기록을 넘을 수 있어요.' : '네잎클로버는 노란 동그라미 안에 있었어요. 다시 찾아볼까요?'));
}

function win() {
  state = 'over'; effects = [];
  saveRun();
  beep([523, 659, 784, 1047, 1319, 1568]);
  showResult('완주했어요!', `화면 ${LAST_STAGE}개를 모두 깼어요. 시간도 ${Math.ceil(time)}초나 남았어요!`);
}

const sec = v => `${v.toFixed(1)}초`;
function showStats() {
  const rows = [['칭호', titleOf(found)]];
  if (finds.length) rows.push(['가장 빨리 찾은 시간', sec(Math.min(...finds))],
    ['평균', sec(finds.reduce((a, b) => a + b) / finds.length)]);
  $('stats').replaceChildren(...rows.map(([name, value]) => {
    const row = document.createElement('div');
    row.append(Object.assign(document.createElement('dt'), { textContent: name }),
      Object.assign(document.createElement('dd'), { textContent: value }));
    return row;
  }));
  $('stats').hidden = false;
}
function showResult(title, desc) {
  $('title').textContent = title;
  $('desc').textContent = desc;
  $('start').textContent = '다시 시작';
  $('hud').hidden = true; $('panel').hidden = false;
  showStats();
  rank.showResult(modeName(), found);
  showRecords();
  $('start').focus({ preventScroll: true });
}

// ---------- 친구 대전 ----------
const say = text => { $('duel-say').textContent = text; };
function openLobby(code = '') {
  state = 'menu'; stage = 0; found = 0; effects = []; after = null;
  $('hud').hidden = true; $('panel').hidden = false;
  $('card').hidden = true; $('duel').hidden = false;
  $('lobby').hidden = false; $('room').hidden = true;
  $('open').disabled = $('join').disabled = false;
  if (code) $('join-code').value = code;
  say(''); resize();
}
function leaveDuel() {
  duel?.leave();
  duel = round = null;
  $('board').hidden = true; $('restart').hidden = false;
  $('hud').classList.remove('duel'); $('home').textContent = '홈으로';
}
function closeDuel() {
  leaveDuel();
  $('duel').hidden = true; $('card').hidden = false;
  goHome();
}
function enterRoom(join) {
  const name = cleanName($('nick').value), code = $('join-code').value.trim();
  if (join && !/^\d{4}$/.test(code)) { say('코드 숫자 4자리를 넣어 주세요.'); $('join-code').focus(); return; }
  try { localStorage.setItem('clover-name', $('nick').value.trim()); } catch {}
  $('open').disabled = $('join').disabled = true;
  say(join ? '방을 찾고 있어요…' : '방을 만들고 있어요…');
  beep([523], 'sine', .04);            // 아이폰은 손으로 누를 때 소리를 켜 둬야 한다
  duel = new Duel({ room: showRoom, go: duelGo, win: duelWin, none: duelNone, end: duelEnd,
    fail: text => { leaveDuel(); openLobby(); say(text); beep([196, 147], 'square', .05); } });
  const area = { w: innerWidth, h: innerHeight - (innerWidth > 720 ? 110 : 150) };   // 위쪽 버튼을 뺀 자리
  if (join) duel.join(code, name, area); else duel.host(name, area);
}
function showRoom() {
  showBoard();
  if (duel.playing) return;            // 게임 중에 누가 나가면 점수판만 바뀐다
  $('lobby').hidden = true; $('room').hidden = false;
  if ($('code').textContent !== duel.code) {
    $('code').textContent = duel.code;
    $('qr').innerHTML = renderSVG(linkTo({ room: duel.code }), { border: 1 });
    $('room-title').textContent = duel.isHost ? '방이 열렸어요' : '방에 들어왔어요';
  }
  const ranked = [...duel.players].sort((a, b) => b.score - a.score), top = ranked[0]?.score;
  $('seats').replaceChildren(...ranked.map(p => {
    const li = document.createElement('li');
    li.className = top && p.score === top ? 'top' : '';
    li.append(Object.assign(document.createElement('span'), { textContent: p.name + (p.id === duel.me ? ' (나)' : '') }),
      Object.assign(document.createElement('span'), { textContent: top ? `${p.score}점` : p.id === 'host' ? '방장' : '준비됐어요' }));
    return li;
  }));
  const alone = duel.players.length < 2;
  $('go').hidden = !duel.isHost; $('go').disabled = alone;
  say(alone ? '친구가 들어오면 시작할 수 있어요.' : duel.isHost ? `${GOAL}점을 먼저 얻으면 이겨요.` : '방장이 시작하기를 기다리고 있어요.');
}
function showBoard() {
  $('board').replaceChildren(...duel.players.map(p => Object.assign(document.createElement('span'),
    { textContent: `${p.name} ${p.score}`, className: p.id === duel.me ? 'me' : '' })));
}
function duelGo(m) {
  const n = (v, a, b) => clamp(Number(v) || 0, a, b);   // 다른 브라우저가 보낸 값이라 범위를 지킨다
  round = { r: n(m.r, 1, 999), count: n(m.count, 40, 600), cover: n(m.cover, 0, 3),
    w: n(m.w, 150, 4000), h: n(m.h, 150, 4000), seed: n(m.seed, 0, 2 ** 31), u: n(m.u, 0, 1), v: n(m.v, 0, 1),
    frozen: 0, begin: performance.now() + n(m.wait, 500, 5000) };
  state = 'wait'; effects = []; after = null; time = LIMIT; lastTick = -1;
  document.activeElement?.blur();
  $('guide').close();
  $('panel').hidden = true; $('hud').hidden = false; $('hud').classList.add('duel');
  $('board').hidden = false; $('restart').hidden = true; $('home').textContent = '나가기';
  showBoard(); hud(); resize();
}
function duelTick(now) {
  if (state === 'wait') {
    const left = Math.ceil((round.begin - now) / 1000);
    if (now >= round.begin) {
      state = 'play'; lastTick = -1;
      resize();                        // 네잎은 시작하는 순간에 심는다
      round.begin = performance.now();
      beep([784, 1047]);
    } else if (left !== lastTick) { lastTick = left; beep([523], 'sine', .08); }
  } else if (state === 'play') {
    time = Math.max(0, LIMIT - (now - round.begin) / 1000);
    hud();
  }
}
function duelTap(x, y) {
  const now = performance.now();
  if (now < round.frozen || time <= 0) return;
  if (hit(x, y)) {
    state = 'sent';
    duel.claim(round.r, now - round.begin);
  } else {
    round.frozen = now + FREEZE * 1000;
    beep([196, 147], 'square', .05);
  }
}
function duelWin(m) {
  showBoard();
  if (!round || m.r !== round.r) return;
  if (state === 'wait') { round.begin = 0; duelTick(performance.now()); }
  const mine = m.id === duel.me, took = sec(clamp(Number(m.ms) || 0, 0, LIMIT * 1000) / 1000);
  const late = state === 'sent';
  state = 'found'; round.frozen = 0;
  if (mine) { lift(`${took}! +1점`); beep([659, 784, 988, 1319]); }
  else {
    effects = [{ kind: 'reveal', t: 0, life: 1e9 },
      { kind: 'text', t: 0, life: 2.6, x: W / 2, y: H * .3, text: `${duel.nameOf(m.id)} ${took}${late ? ', 간발의 차!' : ''}`, color: '#ffd84a' }];
    beep([392, 330]);
  }
}
function duelNone(m) {
  if (!round || m.r !== round.r) return;
  if (state === 'wait') { round.begin = 0; duelTick(performance.now()); }
  state = 'found'; round.frozen = 0;
  effects = [{ kind: 'reveal', t: 0, life: 1e9 },
    { kind: 'text', t: 0, life: 2.6, x: W / 2, y: H * .3, text: '아무도 못 찾았어요', color: '#ffb092' }];
}
function duelEnd() {
  const ranked = [...duel.players].sort((a, b) => b.score - a.score), top = ranked[0], mine = top.id === duel.me;
  const early = top.score < GOAL;      // 모두 나가서 일찍 끝난 판
  round = null; state = 'menu'; stage = 0; effects = []; after = null;
  $('hud').hidden = true; $('panel').hidden = false;
  showRoom();
  $('room-title').textContent = early ? '친구가 나갔어요' : mine ? '내가 이겼어요!' : `${top.name} 승리!`;
  $('go').textContent = '한 판 더';
  beep(mine ? [523, 659, 784, 1047, 1319, 1568] : [392, 330, 262]);
}

// ---------- 효과와 루프 ----------
function drawEffects(dt) {
  f.setTransform(1, 0, 0, 1, 0, 0);
  f.clearRect(0, 0, fx.width, fx.height);
  f.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);
  const R = scene.R, at = scene.lucky && scene.luckyAt();
  for (const e of effects) {
    e.t += dt;
    const p = clamp(e.t / e.life, 0, 1);
    if (e.kind === 'reveal') {
      f.fillStyle = 'rgba(2,14,5,.6)';
      f.beginPath(); f.rect(0, 0, W, H); f.arc(at.x, at.y, R * 1.35, 0, Math.PI * 2, true); f.fill();
      f.strokeStyle = '#ffd84a'; f.lineWidth = 4;
      f.beginPath(); f.arc(at.x, at.y, R * 1.35, 0, Math.PI * 2); f.stroke();
    } else if (e.kind === 'lift') {
      // 네잎이 떠오르는 동안 금빛 고리가 퍼진다
      const k = Math.min(1, e.t / .8), ease = 1 - (1 - k) ** 3;
      f.globalAlpha = 1 - k;
      f.strokeStyle = '#ffd84a'; f.lineWidth = 2 + 8 * (1 - k);
      f.beginPath(); f.arc(at.x, at.y, R * (1 + 3 * ease), 0, Math.PI * 2); f.stroke();
    } else if (e.kind === 'text') {
      f.globalAlpha = Math.min(1, (1 - p) * 3);
      f.font = '26px Jua, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
      f.textAlign = 'center';
      const half = f.measureText(e.text).width / 2 + 10;
      const x = clamp(e.x, half, W - half), y = Math.max(round ? 40 : 100, e.y) - (calm ? 0 : p * 24);
      f.lineWidth = 7; f.lineJoin = 'round'; f.strokeStyle = '#08200c';
      f.strokeText(e.text, x, y);
      f.fillStyle = e.color; f.fillText(e.text, x, y);
    }
    f.globalAlpha = 1;
  }
  effects = effects.filter(e => e.t < e.life);
  if (round) drawDuel();
}

function drawDuel() {
  const now = performance.now(), wait = state === 'wait', frozen = state === 'play' && now < round.frozen;
  if (!wait && !frozen) return;
  f.fillStyle = frozen ? 'rgba(20,32,60,.6)' : 'rgba(2,14,5,.72)';
  f.fillRect(0, 0, W, H);
  f.textAlign = 'center';
  const put = (text, y, px, color) => {
    f.font = `${px}px Jua, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    f.fillStyle = color; f.fillText(text, W / 2, y);
  };
  if (frozen) {
    put('세잎이에요', H / 2 - 10, 34, '#f6f3df');
    put(`${((round.frozen - now) / 1000).toFixed(1)}초 뒤에 다시 찾아요`, H / 2 + 34, 24, '#f6f3df');
  } else {
    put(`${round.r}라운드`, H / 2 - 80, 34, '#f6f3df');
    put(Math.max(1, Math.ceil((round.begin - now) / 1000)), H / 2 + 50, 120, '#ffd84a');
  }
}

let prev = performance.now();
function frame(now) {
  const dt = clamp((now - prev) / 1000, 0, .1);   // 탭을 벗어나면 시간이 멈춘다
  prev = now;
  if (round) duelTick(performance.now());
  else if (state === 'play') {
    time -= dt; spent += dt;
    const s = Math.ceil(time);
    if (s !== lastTick) { lastTick = s; if (s <= 5 && s > 0) beep([880], 'sine', .06); }
    if (time <= 0) gameOver(); else hud();
  }
  scene.brush(dt, calm ? .4 : 1);
  const up = effects.find(e => e.kind === 'lift');
  scene.setLift(up ? 1 - (1 - Math.min(1, up.t / .45)) ** 3 : 0);
  scene.render();
  drawEffects(dt);
  if (after && (after.t -= dt) <= 0) { const fn = after.fn; after = null; fn(); }
  requestAnimationFrame(frame);
}

// 누른 자리에서 그대로 떼면 고르기, 누른 채 움직이면 훑기
let press = null;
const onField = (x, y) => [(x - view.x) / view.k, (y - view.y) / view.k];   // 화면 자리 → 풀밭 자리
addEventListener('pointermove', e => { const [x, y] = onField(e.clientX, e.clientY); scene.hand = { x, y }; });
field.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0) return;
  press = { x: e.clientX, y: e.clientY };
  if (e.pointerType !== 'mouse') scene.touch(...onField(e.clientX, e.clientY));
});
field.addEventListener('pointerup', e => {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 12) tap(...onField(press.x, press.y));
  press = null;
});
field.addEventListener('pointercancel', () => press = null);
document.documentElement.addEventListener('pointerleave', () => scene.leave());
$('start').onclick = start;
// 난이도를 고르면 설명 속 숫자와 최고 기록도 그 난이도 것으로 바뀐다
function setMode(name) {
  mode = MODES[name] ?? MODES.normal;
  const rules = [
    ['제한 시간', `${TIME}초`],
    ['세잎을 누르면', `−${mode.miss}초`, 'minus'],
    ['완주', `화면 ${LAST_STAGE}개`],
  ];
  $('rules').replaceChildren(...rules.map(([name, value, kind = '']) => {
    const row = document.createElement('div');
    row.append(Object.assign(document.createElement('dt'), { textContent: name }),
      Object.assign(document.createElement('dd'), { textContent: value, className: kind }));
    return row;
  }));
  $('guide-note').innerHTML = '뒤로 갈수록 클로버가 많아지고 네잎이 더 가려져요.';
  const label = mode === MODES.hard ? '어려움' : '보통';
  $('guide-title').textContent = `게임 방법 · ${label}`;
  $('log-title').textContent = `최고 기록 · ${label}`;
  showRecords();
}
$('modes').onchange = e => {
  setMode(e.target.value);
  rank.hideResult();                   // 순위 문구는 방금 한 난이도 것이다
  try { localStorage.setItem('clover-mode', e.target.value); } catch {}
};
$('help').onclick = () => { $('guide').showModal(); $('guide').scrollTop = 0; };
$('guide-close').onclick = () => $('guide').close();
$('guide').onclick = e => { if (e.target === $('guide')) $('guide').close(); };   // 바깥을 눌러도 닫힌다
$('home').onclick = goHome;
$('restart').onclick = restart;
$('mute').onclick = () => {
  muted = !muted;
  $('mute').textContent = muted ? '소리 켜기' : '소리 끄기';
  $('mute').setAttribute('aria-pressed', muted);
};

rank.init(modeName);
$('versus').onclick = () => openLobby();
$('open').onclick = () => enterRoom(false);
$('lobby').onsubmit = e => { e.preventDefault(); if (!$('join').disabled) enterRoom(!!$('join-code').value.trim()); };
$('go').onclick = () => duel?.start();
$('duel-exit').onclick = closeDuel;
$('invite-send').onclick = async () => {
  const url = linkTo({ room: duel.code }), text = `네잎클로버 대전하자! 방 코드 ${duel.code}`;
  if (navigator.share) {
    try { await navigator.share({ text: `${text}\n${url}` }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  say(await copy(`${text}\n${url}`) ? '초대 글을 복사했어요. 친구에게 붙여넣어 주세요.' : `친구에게 코드 ${duel.code}를 알려주세요.`);
};

const query = new URLSearchParams(location.search);
let saved;
try { saved = localStorage.getItem('clover-mode'); } catch {}
const picked = saved === 'hard' ? 'hard' : 'normal';
document.querySelector(`#modes [value=${picked}]`).checked = true;
setMode(picked);
try { $('nick').value = localStorage.getItem('clover-name') ?? ''; } catch {}
try {
  scene = new Field(field);
  resize();
  requestAnimationFrame(frame);
  // 초대 링크(?room=코드)로 들어온 경우
  if (/^\d{4}$/.test(query.get('room'))) openLobby(query.get('room'));
} catch (err) {
  console.error(err);
  $('desc').textContent = '이 브라우저에서는 3D 화면을 열 수 없어요. 최신 크롬이나 사파리에서 열어주세요.';
  $('start').hidden = $('versus').hidden = true;
}
