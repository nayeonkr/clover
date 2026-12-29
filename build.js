// src/를 묶어 더블클릭으로 열리는 index.html 하나로 만든다
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [entry = 'src/main.js', out = 'index.html'] = process.argv.slice(2);
const { outputFiles } = await build({
  entryPoints: [entry], bundle: true, minify: out === 'index.html', format: 'iife',
  target: 'es2022', charset: 'utf8', write: false, logLevel: 'error',
});
const tag = '<script src="game.js"></script>';
const page = readFileSync('src/index.html', 'utf8');
if (!page.includes(tag)) throw Error(`src/index.html에 ${tag} 가 없어요`);
const html = page.replace(tag, () => `<script>\n${outputFiles[0].text}</script>`);
writeFileSync(out, html);
if (out === 'index.html') {   // 인터넷에 올릴 파일만 따로 담는다
  mkdirSync('deploy', { recursive: true });
  writeFileSync('deploy/index.html', html);
  // 전체 랭킹을 저장하는 부분. 필요한 것을 모두 묶어 따로 설치할 것이 없게 한다
  mkdirSync('deploy/netlify/functions/ranking', { recursive: true });
  await build({ entryPoints: ['server/lib.js'], bundle: true, platform: 'node', format: 'esm', target: 'node20',
    charset: 'utf8', outfile: 'deploy/netlify/functions/ranking/lib.mjs', logLevel: 'error' });
  copyFileSync('server/ranking.mjs', 'deploy/netlify/functions/ranking/ranking.mjs');
  copyFileSync('server/netlify.toml', 'deploy/netlify.toml');
  copyFileSync('src/og.jpg', 'deploy/og.jpg');   // 링크를 보냈을 때 뜨는 미리보기 그림
}
console.log(`${out} 완성`);
