// 전체 랭킹: 닉네임별 최고 기록을 Netlify 저장소(Blobs)의 문서 하나에 모은다
// players: { 비밀번호 역할을 하는 기기 번호의 해시: { name, normal: { n, at }, hard: { n, at } } }
import { createHash } from 'node:crypto';
import { getStore } from '@netlify/blobs';

const KEY = 'players', MODES = ['normal', 'hard'];
const LAST_STAGE = 50;         // src/main.js의 LAST_STAGE와 같아야 한다
const TOP = 50;                // 화면에 보내는 순위 수
const KEEP = 5000;             // 저장하는 최대 인원. 넘으면 기록이 낮은 사람부터 빠진다
const BAD = ['시발', '씨발', 'ㅅㅂ', '병신', 'ㅂㅅ', '개새끼', '새끼', '좆', '보지', '자지', '섹스', '느금', '니애미', 'fuck', 'shit', 'sex', 'nigg'];

const clean = v => typeof v === 'string' ? [...v.normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, 8).join('').trim() : '';
const same = name => name.toLowerCase().replace(/\s/g, '');
const json = (body, status = 200) => Response.json(body, { status, headers: {
  'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'cache-control': 'no-store' } });

function view(players, me) {
  const out = {};
  for (const mode of MODES) {
    const list = Object.entries(players).filter(([, p]) => p[mode])
      .sort(([, a], [, b]) => b[mode].n - a[mode].n || a[mode].at - b[mode].at);   // 같은 개수면 먼저 세운 사람이 위
    const at = me ? list.findIndex(([id]) => id === me) : -1;
    out[mode] = { total: list.length, top: list.slice(0, TOP).map(([, p]) => ({ name: p.name, n: p[mode].n })),
      mine: at < 0 ? null : { rank: at + 1, n: list[at][1][mode].n } };
  }
  return out;
}

export async function handle(req) {
  if (req.method === 'OPTIONS') return json({});
  const store = getStore({ name: 'ranking', consistency: 'strong' });
  if (req.method === 'GET') return json(view(await store.get(KEY, { type: 'json' }) ?? {}));
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  let m;
  try { const text = await req.text(); m = text.length < 1000 && JSON.parse(text); } catch {}
  const name = clean(m?.name);
  if (typeof m?.id !== 'string' || !/^[0-9a-f]{32}$/.test(m.id) || !name) return json({ error: 'input' }, 400);
  if (BAD.some(w => same(name).includes(w))) return json({ error: 'bad-name' }, 400);
  const scores = {};
  for (const mode of MODES) {
    const n = m[mode] ?? 0;
    if (!Number.isInteger(n) || n < 0 || n > LAST_STAGE) return json({ error: 'input' }, 400);
    scores[mode] = n;
  }

  const me = createHash('sha256').update(m.id).digest('hex').slice(0, 32);
  // 여러 명이 동시에 올려도 서로 덮어쓰지 않게, 그사이 바뀌었으면 다시 읽어 저장한다
  for (let i = 0; i < 12; i++) {
    const got = await store.getWithMetadata(KEY, { type: 'json' });
    let players = got?.data ?? {};
    if (Object.entries(players).some(([id, p]) => id !== me && same(p.name) === same(name))) return json({ error: 'taken' }, 409);
    const mine = players[me] ??= {}, before = JSON.stringify(mine);
    mine.name = name;
    for (const mode of MODES) if (scores[mode] > (mine[mode]?.n ?? 0)) mine[mode] = { n: scores[mode], at: Date.now() };
    if (JSON.stringify(mine) === before) return json(view(players, me));
    const ids = Object.keys(players);
    if (ids.length > KEEP) {
      const best = p => Math.max(p.normal?.n ?? 0, (p.hard?.n ?? 0) * 2);
      players = Object.fromEntries(Object.entries(players).sort(([, a], [, b]) => best(b) - best(a)).slice(0, KEEP));
    }
    const { modified } = await store.setJSON(KEY, players, got ? { onlyIfMatch: got.etag } : { onlyIfNew: true });
    if (modified) return json(view(players, me));
    await new Promise(r => setTimeout(r, 30 + Math.random() * 120 * (i + 1)));
  }
  return json({ error: 'busy' }, 503);
}
