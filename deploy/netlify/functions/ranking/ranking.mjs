// 전체 랭킹 주소. 실제 일은 lib.mjs가 한다 (Netlify가 아래 설정을 읽으므로 이 모양을 유지할 것)
import { handle } from './lib.mjs';

export default async req => handle(req);

export const config = {
  path: '/api/ranking',
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
