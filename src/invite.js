// 친구 초대: 링크 만들기와 복사
const SITE = 'https://find-clover.netlify.app/';
// 인터넷에 올린 곳에서는 그 주소를, 내 컴퓨터에서 열었을 때는 공개 주소를 쓴다
const local = location.protocol === 'file:' || /^(localhost|127\.|\[::1\])/.test(location.hostname);
export const HOME = local ? SITE : location.origin + '/';
export function linkTo(params = {}) {
  const url = new URL(local ? SITE : location.origin + location.pathname);
  for (const k in params) url.searchParams.set(k, params[k]);
  return url.href;
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const t = Object.assign(document.createElement('textarea'), { value: text });
  document.body.append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}
