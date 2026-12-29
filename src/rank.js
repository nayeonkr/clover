// 전체 랭킹 화면. 최고 기록은 기기에 먼저 남기고 인터넷에 올린다. 못 올리면 다음 판에 다시 올린다
import { HOME } from './invite.js';
import { cleanName } from './duel.js';

const $ = id => document.getElementById(id);
const API = HOME + 'api/ranking';
const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const bestKey = mode => 'clover-rank-' + mode;
const best = mode => +get(bestKey(mode)) || 0;
const el = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });

let name = get('clover-rank-name') ?? '', secret = get('clover-rank-id');
let shown = 'normal', data = null, last = null;

const WHY = {
  taken: '다른 사람이 쓰고 있는 닉네임이에요. 다른 걸로 해주세요.',
  'bad-name': '쓸 수 없는 닉네임이에요. 다른 걸로 해주세요.',
  busy: '지금 사람이 많아요. 잠시 뒤에 다시 해주세요.',
};
async function call(body) {
  let res, out;
  try {
    res = await fetch(API, body && { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
    out = await res.json();
  } catch { throw Error('랭킹에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'); }
  if (!res.ok) throw Error(WHY[out.error] ?? '랭킹에 올리지 못했어요. 잠시 뒤에 다시 해주세요.');
  return out;
}
async function sync(as = name) {
  if (!secret) {
    secret = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    set('clover-rank-id', secret);
  }
  data = await call({ id: secret, name: as, normal: best('normal'), hard: best('hard') });
  if (as !== name) { name = as; set('clover-rank-name', name); }
  return data;
}

// 한 판이 끝날 때마다 부른다
export function report(mode, n) {
  if (n > best(mode)) set(bestKey(mode), n);
  last = name ? sync().then(() => '', e => e.message) : null;
}
export function showResult(mode, n) {
  $('enroll').hidden = !!name || !n;
  $('enroll-name').value ||= get('clover-name') ?? '';
  const job = last;
  $('rank-say').textContent = job ? '전체 순위를 확인하고 있어요…' : '';
  job?.then(error => { if (job === last) $('rank-say').textContent = error || line(mode); });
}
export function hideResult() { last = null; $('enroll').hidden = true; $('rank-say').textContent = ''; }
function line(mode) {
  const r = data?.[mode];
  return r?.mine ? `전체 ${r.total}명 중 ${r.mine.rank}위예요! (${name}, 최고 ${r.mine.n}개)` : '';
}

async function enroll(input, say, button) {
  if (!input.value.trim()) { say.textContent = '닉네임을 넣어 주세요.'; input.focus(); return false; }
  button.disabled = true; say.textContent = '올리고 있어요…';
  try {
    await sync(cleanName(input.value));
    if (!get('clover-name')) { set('clover-name', name); $('nick').value = name; }
    say.textContent = '';
    return true;
  } catch (e) { say.textContent = e.message; return false; }
  finally { button.disabled = false; }
}

function draw() {
  const r = data?.[shown];
  document.querySelector(`#rank-modes [value=${shown}]`).checked = true;
  const row = (rank, who, n, mine) => {
    const li = document.createElement('li');
    li.className = mine ? 'mine' : '';
    li.append(el('span', `${rank}위`), el('span', who), el('span', `${n}개`));
    return li;
  };
  $('rank-list').replaceChildren(...(r?.top ?? []).map((p, i) => row(i + 1, p.name, p.n, r.mine?.rank === i + 1)));
  if (r?.mine && r.mine.rank > r.top.length) $('rank-list').append(row(r.mine.rank, name, r.mine.n, true));
  $('rank-list').hidden = !r?.total;
  if (r) $('rank-info').textContent = !r.total ? '아직 아무도 없어요. 첫 번째가 되어보세요!'
    : r.mine ? `모두 ${r.total}명 중 나는 ${r.mine.rank}위`
    : name ? `모두 ${r.total}명 · 이 난이도로 한 판 하면 내 순위가 나와요` : `모두 ${r.total}명`;
  $('rank-name').value = name;
  $('rank-save').textContent = name ? '바꾸기' : '정하기';
}
export async function open(mode) {
  shown = mode; data = null;
  draw();
  $('rank-info').textContent = '불러오고 있어요…'; $('rank-error').textContent = '';
  $('ranking').showModal();
  $('rank-close').focus({ preventScroll: true });
  try { data = name ? await sync() : await call(); draw(); }
  catch (e) { $('rank-info').textContent = e.message; }
}

export function init(modeName) {
  $('rank-open').onclick = () => open(modeName());
  $('rank-close').onclick = () => $('ranking').close();
  $('ranking').onclick = e => { if (e.target === $('ranking')) $('ranking').close(); };
  $('rank-modes').onchange = e => { shown = e.target.value; draw(); };
  $('rank-form').onsubmit = async e => {
    e.preventDefault();
    if (await enroll($('rank-name'), $('rank-error'), $('rank-save'))) {
      draw(); $('rank-error').textContent = '저장했어요.';
      if (!$('enroll').hidden) { $('enroll').hidden = true; $('rank-say').textContent = line(modeName()); }
    }
  };
  $('enroll').onsubmit = async e => {
    e.preventDefault();
    if (await enroll($('enroll-name'), $('rank-say'), $('enroll-go'))) { $('enroll').hidden = true; $('rank-say').textContent = line(modeName()); }
  };
}
