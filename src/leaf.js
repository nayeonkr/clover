// 클로버 모양(지오메트리)과 잎 무늬(텍스처). 단위: 클로버 반지름 = 1
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const STEM = 2.6;                 // 줄기 길이

// 텍스처가 덮는 잎의 범위
const X = .65, Y0 = -.04, Y1 = 1.1;
const toUV = (x, y) => [(x / X + 1) / 2, (y - Y0) / (Y1 - Y0)];

function outline(seg) {
  const curve = new THREE.CurvePath();
  const v = (x, y) => new THREE.Vector2(x, y);
  // 하트의 오른쪽 반쪽. 왼쪽은 뒤집어서 만든다
  const parts = [new THREE.CubicBezierCurve(v(0, 0), v(.3, .12), v(.66, .42), v(.57, .74)),
    new THREE.CubicBezierCurve(v(.57, .74), v(.5, 1.03), v(.15, 1.06), v(0, .9))];
  const half = seg / 2, right = [];
  for (let i = 0; i <= half; i++) {
    const t = i / half * 2;
    right.push(t <= 1 ? parts[0].getPoint(t) : parts[1].getPoint(t - 1));
  }
  return [...right, ...right.slice(1, -1).reverse().map(p => v(-p.x, p.y))];
}

// 가운데 잎맥을 따라 접히고, 끝이 살짝 처진 잎
const height = (x, y) => .62 * Math.sqrt(x * x + .003) - .62 * x * x - .42 * (y - .4) ** 2;
const slopeX = x => .62 * x / Math.sqrt(x * x + .003) - 1.24 * x;
const slopeY = y => -.84 * (y - .4);

function leafGeometry(seg, rings, width) {
  const edge = outline(seg), pos = [], nor = [], uv = [], col = [], index = [];
  for (const r of rings) for (const p of edge) {
    const x = p.x * r * width, y = .55 + (p.y - .55) * r;
    const n = new THREE.Vector3(-slopeX(x), -slopeY(y), 1).normalize();
    pos.push(x, y + .05, height(x, y)); nor.push(n.x, n.y, n.z);
    uv.push(...toUV(p.x * r, y));
    const c = r === 1 ? 1.35 : 1;        // 가장자리를 밝혀 잎끼리 구분되게
    col.push(c, c, c);
  }
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < seg; i++) {
    const a = k * seg + i, b = k * seg + (i + 1) % seg;
    index.push(a, a + seg, b + seg);
    if (k) index.push(a, b + seg, b);
  }
  return build(pos, nor, uv, col, index);
}

function build(pos, nor, uv, col, index) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  return g;
}

function stemGeometry() {
  const path = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, -.06),
    new THREE.Vector3(.05, .03, -STEM * .45), new THREE.Vector3(0, 0, -STEM)]);
  const g = new THREE.TubeGeometry(path, 5, .035, 5);
  const n = g.attributes.position.count;
  // 잎 바깥의 빈 자리 색을 쓴다
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(n).fill([.02, .02]).flat(), 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n * 3).fill(1.1), 3));
  return g;
}

export function cloverGeometry(leaves, detailed = true) {
  const width = leaves === 4 ? .84 : .96;
  const parts = [];
  for (let i = 0; i < leaves; i++) {
    const g = detailed ? leafGeometry(24, [0, .35, .7, .93, 1], width) : leafGeometry(12, [0, .6, 1], width);
    // 잎마다 조금씩 다르게
    g.scale(1 - i * .025, 1 - i * .025, 1);
    parts.push(g.rotateZ(i * Math.PI * 2 / leaves + (i % 2 ? .05 : -.04)));
  }
  if (detailed) parts.push(stemGeometry());
  return mergeGeometries(parts);
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function leafTextures(size = 512) {
  const make = shade => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const c = cv.getContext('2d'), img = c.createImageData(size, size);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const x = ((i + .5) / size * 2 - 1) * X, y = Y0 + (1 - (j + .5) / size) * (Y1 - Y0);
      img.data.set([...shade(Math.abs(x), y).map(v => Math.min(255, v * 255)), 255], (j * size + i) * 4);
    }
    c.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(cv);
    t.anisotropy = 8;
    return t;
  };
  const vein = (x, y) => Math.sin((y - x * .75) * 46) * smooth(.02, .12, x);
  const map = make((x, y) => {
    let v = .56 + vein(x, y) * .025;
    const mark = 1 - smooth(0, .11, Math.abs(y - .56 + x * .5));   // 토끼풀 특유의 연한 무늬
    v += mark * .2;
    v += (1 - smooth(.006, .022, x)) * .2;                         // 가운데 잎맥
    v *= .35 + .65 * smooth(0, .34, y);                            // 잎이 모이는 곳은 어둡게
    return [v + mark * .02, v + mark * .05, v].map(a => a ** (1 / 2.2));
  });
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = make((x, y) => { const v = .5 + vein(x, y) * .4; return [v, v, v]; });
  return { map, bump };
}
