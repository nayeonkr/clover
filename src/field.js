// three.js 장면: 카메라, 빛, 클로버 심기, 손으로 훑는 움직임
// 좌표: x 오른쪽, y 화면 위쪽, z 카메라 쪽. 바닥에서 1 = 화면 1px
import * as THREE from 'three';
import { cloverGeometry, leafTextures, STEM } from './leaf.js';

const TILT = .27;                        // 카메라 기울기. 멀미가 나지 않게 고정한다
const SPRING = 60, DAMP = 10;            // 훑은 뒤 일어나는 힘, 흔들림이 잦아드는 정도
const PUSH = 2.6;                        // 손에 눕는 정도

// 대전에서는 같은 씨앗(seed)으로 뽑아 모든 기기에 똑같은 풀밭을 심는다
let random = Math.random;
const seeded = a => () => {
  a = a + 0x6D2B79F5 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const rand = (a, b) => a + random() * (b - a);
// 브라우저마다 sort 방식이 달라 순서가 어긋나지 않도록 직접 섞는다
function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
const clamp = THREE.MathUtils.clamp;

// 배포하면 Netlify 배지가 덮는 오른쪽 아래 구석(px). 네잎은 여기를 피한다
const BADGE = { w: 210, h: 70 };

export class Field {
  R = 30; lucky = null; clovers = []; W = 1; H = 1;
  hand = null; #handPrev = null; #meshes = [];

  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;    // 움직일 때만 그림자를 다시 그린다
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x061207);
    this.camera = new THREE.PerspectiveCamera();
    this.sky = new THREE.HemisphereLight(0xdff2e4, 0x16301a, 1.1);
    this.sky.position.set(0, 0, 1);
    this.sun = new THREE.DirectionalLight(0xfff3d2, 4.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.scene.add(this.sky, this.sun);

    const { map, bump } = leafTextures();
    const look = { map, bumpMap: bump, bumpScale: .3, specular: 0x080a07, shininess: 30, vertexColors: true, side: THREE.DoubleSide };
    this.leafMat = new THREE.MeshPhongMaterial(look);
    this.luckyMat = new THREE.MeshPhongMaterial(look);
    this.shape = { top: cloverGeometry(3), low: cloverGeometry(3, false), lucky: cloverGeometry(4) };
  }

  // W×H 크기 풀밭을 화면의 (x, y)에 k배로 보여준다
  resize(W, H, { x = 0, y = 0, k = 1 } = {}) {
    this.W = W; this.H = H;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2) * k);
    this.renderer.setSize(W, H, false);
    Object.assign(this.renderer.domElement.style, { left: x + 'px', top: y + 'px', width: W * k + 'px', height: H * k + 'px' });
    const D = Math.max(W, H) * 1.15, S = Math.hypot(W, H) * .72, cam = this.camera;
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(H / 2 / D));
    cam.aspect = W / H; cam.near = D * .3; cam.far = D * 3; this.D = D;
    cam.position.set(0, -Math.sin(TILT) * D, Math.cos(TILT) * D);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    this.sun.position.set(-.53, .44, .73).multiplyScalar(S * 2);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -S; sc.right = sc.top = S; sc.near = S * .5; sc.far = S * 3.5;
    sc.updateProjectionMatrix();
  }

  // 3D 위치 → 화면 px. k는 확대 비율
  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z);
    const depth = -v.clone().applyMatrix4(this.camera.matrixWorldInverse).z;
    v.project(this.camera);
    return { x: (v.x + 1) / 2 * this.W, y: (1 - v.y) / 2 * this.H, k: this.D / depth };
  }
  // 화면 px → 높이 z 평면 위의 위치
  unproject(sx, sy, z) {
    const o = this.camera.position;
    const d = new THREE.Vector3(sx / this.W * 2 - 1, 1 - sy / this.H * 2, .5).unproject(this.camera).sub(o);
    return [o.x + d.x * (z - o.z) / d.z, o.y + d.y * (z - o.z) / d.z];
  }
  luckyAt() { const { hx, hy, hz } = this.lucky; return this.project(hx, hy, hz); }

  // 흔들린 격자에서 화면에 들어오는 자리만 고른다
  #spots(step, z) {
    const { W, H } = this, list = [], big = Math.max(W, H), pad = big * .07 + step;
    for (let y = -H / 2 - big * .3, row = 0; y < H / 2 + big * .3; y += step * .9, row++)
      for (let x = -W / 2 - big * .3 - (row % 2) * step / 2; x < W / 2 + big * .3; x += step) {
        const o = { x: x + rand(-.24, .24) * step, y: y + rand(-.24, .24) * step, z, s: rand(.84, 1.06) };
        const p = this.project(o.x, o.y, z);
        if (p.x > -pad && p.x < W + pad && p.y > -pad && p.y < H + pad) list.push(o);
      }
    return list;
  }

  // count: 맨 위층 클로버 수, headroom: 위쪽에서 비워둘 높이(px), cover: 네잎을 가릴 클로버 수(최대), sure: 그 수를 꼭 채울지
  // gap: 클로버 사이 최소 간격(px), spot: 대전용 { u, v, seed }. 네잎 자리(0~1)와 풀밭 씨앗
  build(count, hide, headroom, { cover = 0, sure = false, gap = 32, spot = null } = {}) {
    random = spot ? seeded(spot.seed) : Math.random;
    const { W, H } = this, step = Math.max(gap, Math.sqrt(W * H / count)), R = this.R = step * .55;
    const GAP = R * .34;                 // 겹치는 클로버끼리 벌리는 높이
    const low = [], top = [];
    for (const [depth, dark, give] of [[-2.1, .1, .15], [-1.2, .3, .4]])
      for (const o of this.#spots(step * .92, depth * R)) {
        o.z += rand(-.25, .25) * R; low.push(Object.assign(o, { dark, give }));
      }
    this.lucky = null;
    if (hide) {
      const m = Math.min(R * 1.4 + 14, W * .3), z = GAP * 3;
      const y0 = headroom + R * 1.2 + 24, yBadge = H - BADGE.h - R * 1.2;
      const inBadge = () => sx > W - BADGE.w - R * 1.2 && sy > yBadge;
      let sx, sy;
      if (spot) {
        sx = m + spot.u * (W - 2 * m); sy = y0 + spot.v * (H - m - y0);
        if (inBadge()) sy = yBadge;
      } else do { sx = rand(m, W - m); sy = rand(y0, H - m); } while (inBadge());
      const [x, y] = this.unproject(sx, sy, z);
      this.lucky = { x, y, z, s: 1, level: 3 };
      top.push(this.lucky);
    }
    const lucky = this.lucky;
    let covers = 0;
    if (lucky && sure) {                 // 네잎 둘레에 고르게 둘러 잎 끝만 덮는다
      const turn = rand(0, Math.PI * 2);
      for (; covers < cover; covers++) {
        const a = turn + (covers + rand(-.15, .15)) * Math.PI * 2 / cover, d = R * rand(1.38, 1.55);
        const level = 4 + covers % 2;
        top.push({ x: lucky.x + Math.cos(a) * d, y: lucky.y + Math.sin(a) * d, z: level * GAP, s: rand(.9, 1.06), level });
      }
    }
    for (const o of shuffle(this.#spots(step, 0))) {
      const near = top.filter(p => Math.hypot(p.x - o.x, p.y - o.y) < R * 1.8);
      const beside = lucky && near.includes(lucky), gap = beside && Math.hypot(lucky.x - o.x, lucky.y - o.y);
      // 네잎 옆의 잎은 네잎보다 낮게 두되, 단계에 따라 몇 개만 잎 끝을 살짝 덮게 한다
      const over = beside && covers < cover && gap > R * 1.35 && gap < R * 1.65;
      const limit = beside && !over ? 2 : 5;
      let level = over ? 4 : 0;
      while (near.some(p => p.level === level)) level++;
      if (level > limit) continue;
      if (over) covers++;
      if (lucky && Math.hypot(lucky.x - o.x, lucky.y - o.y) < R * .8) continue;
      top.push(Object.assign(o, { level, z: level * GAP }));
    }

    for (const m of this.#meshes) { this.scene.remove(m); m.dispose(); }
    this.#meshes = []; this.clovers = [];
    this.#plant(this.shape.low, this.leafMat, low, false);
    this.#plant(this.shape.top, this.leafMat, top.filter(o => o !== lucky), true);
    if (lucky) this.#plant(this.shape.lucky, this.luckyMat, [lucky], true);
    this.sun.shadow.normalBias = R * .03;
    this.setLift(0);
    this.renderer.shadowMap.needsUpdate = true;
  }

  #plant(shape, material, list, castShadow) {
    const mesh = new THREE.InstancedMesh(shape, material, list.length), color = new THREE.Color();
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = castShadow; mesh.receiveShadow = true; mesh.frustumCulled = false;
    list.forEach((o, i) => {
      // ox, oy: 손에 밀린 거리 / vx, vy: 속도 / give: 손길에 반응하는 정도
      Object.assign(o, { mesh, i, ox: 0, oy: 0, vx: 0, vy: 0, give: (o.give ?? 1) * rand(.85, 1.15),
        tx: rand(-.16, .16), ty: rand(-.16, .16), spin: rand(0, Math.PI * 2) });
      const young = random() < .16; // 가끔 연둣빛 새잎
      color.setHSL((young ? rand(88, 98) : rand(106, 130)) / 360, rand(.58, .74), young ? rand(.34, .4) : rand(.24, .34));
      mesh.setColorAt(i, color.multiplyScalar(o.dark ?? 1));
      this.#pose(o);
    });
    this.clovers.push(...list);
    this.#meshes.push(mesh);
    this.scene.add(mesh);
  }

  // 뿌리는 그대로 두고 줄기째 눕힌다
  #q = new THREE.Quaternion(); #q2 = new THREE.Quaternion(); #e = new THREE.Euler();
  #v = new THREE.Vector3(); #s = new THREE.Vector3(); #m = new THREE.Matrix4();
  #pose(o, lift = 0) {
    const L = STEM * this.R, off = Math.hypot(o.ox, o.oy), keep = 1 - lift;
    this.#v.set(off ? -o.oy / off : 1, off ? o.ox / off : 0, 0);
    this.#q.setFromAxisAngle(this.#v, Math.min(off / L, .7) * keep);
    this.#v.set(0, 0, L).applyQuaternion(this.#q);
    o.hx = o.x + this.#v.x; o.hy = o.y + this.#v.y; o.hz = o.z - L + this.#v.z;
    this.#q.multiply(this.#q2.setFromEuler(this.#e.set(o.tx * keep, o.ty * keep, o.spin)));
    this.#v.set(o.hx, o.hy, o.hz + lift * this.R * 3.2);
    this.#s.setScalar(this.R * o.s * (1 + lift * .8));
    o.mesh.setMatrixAt(o.i, this.#m.compose(this.#v, this.#q, this.#s));
    o.mesh.instanceMatrix.needsUpdate = true;
  }

  // 찾은 네잎을 0~1만큼 띄우고 나머지는 어둡게
  #lift = 0;
  setLift(v) {
    if (v === this.#lift) return;
    this.#lift = v;
    this.leafMat.color.setScalar(1 - v * .72);
    this.luckyMat.color.setScalar(1 + v * .15);
    if (this.lucky) this.#pose(this.lucky, v);
    this.renderer.shadowMap.needsUpdate = true;
  }

  touch(x, y) { this.hand = this.#handPrev = { x, y }; }   // 손가락이 새로 닿은 자리
  leave() { this.hand = this.#handPrev = null; }

  brush(dt, strength = 1) {
    if (!dt) return;
    const { R, hand } = this, prev = this.#handPrev;
    let ax = 0, ay = 0, dx = 0, dy = 0, fx = 0, fy = 0;
    if (hand && prev) {
      [ax, ay] = this.unproject(prev.x, prev.y, R);
      const [bx, by] = this.unproject(hand.x, hand.y, R);
      dx = bx - ax; dy = by - ay;
      const dist = Math.hypot(dx, dy);
      if (dist > .01) {                  // 빠르게 훑을수록 많이 눕지만 한도가 있다
        const k = Math.tanh(dist / dt / 500) * R * PUSH * strength * SPRING / dist;
        fx = dx * k; fy = dy * k;
      }
    }
    this.#handPrev = hand;
    const reach = Math.max(R * 2.6, 75), len2 = dx * dx + dy * dy, n = Math.ceil(dt * 60), h = dt / n;
    let moved = false;
    for (const o of this.clovers) {
      let gx = 0, gy = 0;
      if (fx || fy) {                    // 이번 프레임에 손이 지나간 선분까지의 거리
        const t = clamp(((o.x - ax) * dx + (o.y - ay) * dy) / len2, 0, 1);
        const d = Math.hypot(o.x - ax - dx * t, o.y - ay - dy * t) / reach;
        if (d < 1) { const w = (1 - d * d) ** 2 * o.give; gx = fx * w; gy = fy * w; }
      }
      if (!gx && !gy && !o.ox && !o.oy) continue;
      for (let i = 0; i < n; i++) {
        o.vx += (gx - SPRING * o.ox - DAMP * o.vx) * h; o.vy += (gy - SPRING * o.oy - DAMP * o.vy) * h;
        o.ox += o.vx * h; o.oy += o.vy * h;
      }
      if (!gx && !gy && Math.abs(o.ox) + Math.abs(o.oy) < .05 && Math.abs(o.vx) + Math.abs(o.vy) < 1)
        o.ox = o.oy = o.vx = o.vy = 0;
      this.#pose(o, o === this.lucky ? this.#lift : 0);
      moved = true;
    }
    if (moved) this.renderer.shadowMap.needsUpdate = true;
  }

  render() { this.renderer.render(this.scene, this.camera); }
}
