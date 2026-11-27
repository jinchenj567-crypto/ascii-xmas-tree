// 3D 场景，最后交给字符画渲染。
// 视觉参照原视频：实心、带光照的模型（光从左上来，左亮右暗），字符画靠明暗出立体感；
// 点云只用在开场文字、金线、雪、星空和消散时的萤火虫。
import * as THREE from 'three';

// ---------- 树形 ----------
const TIERS = Array.from({ length: 6 }, (_, i) => ({
  // 每层更矮、底边更宽：上一层的裙边明显伸出下一层，轮廓呈锯齿状（原片的分层感）
  y0: 0.55 + i * 0.8,
  h: 1.12 - i * 0.04,
  r: 2.85 * (1 - i / 6.6) + 0.18, // 比之前更宽、更矮胖，接近原片
}));
export const TREE_TOP = TIERS[5].y0 + TIERS[5].h;
const THREAD_Y0 = 0.55;
const THREAD_TURNS = 6;

export function treeRadiusAt(y) {
  let r = 0;
  for (const t of TIERS) {
    const u = (y - t.y0) / t.h;
    if (u >= 0 && u <= 1) r = Math.max(r, t.r * Math.pow(1 - u, 0.9));
  }
  return r;
}

// 绕树螺旋：t∈[0,1] 自下而上贴着树面绕 THREAD_TURNS 圈（金线和彩带共用）
function threadAt(t, out = 0) {
  const y = THREAD_Y0 + t * (TREE_TOP - THREAD_Y0 - 0.1);
  const th = t * THREAD_TURNS * Math.PI * 2;
  const r = treeRadiusAt(y) * 1.0 + 0.04 + out;
  return [Math.cos(th) * r, y, Math.sin(th) * r];
}

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
const easeOutBack = (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);

// ---------- 点云共用 ----------
export const shared = {
  uTime: { value: 0 },
  uScale: { value: 100 },
  uGain: { value: 1 },
  uDissolve: { value: 0 },
};

const COMMON = /* glsl */ `
uniform float uTime, uScale, uGain, uSize, uOpacity, uDissolve;
varying vec3 vColor;
varying float vAlpha;
float easeInOut(float x) { return x < 0.5 ? 4.0 * x * x * x : 1.0 - pow(-2.0 * x + 2.0, 3.0) / 2.0; }
// 消散：像萤火虫一样慢慢飘上天
vec3 dissolveOffset(vec3 seed) {
  float d = uDissolve;
  return vec3(sin(uTime * 0.7 + seed.x * 20.0) * 0.6 * d,
              d * (1.2 + seed.y * 3.5),
              cos(uTime * 0.6 + seed.z * 20.0) * 0.6 * d);
}
float dissolveAlpha(vec3 seed) {
  return 1.0 - smoothstep(0.25 + seed.x * 0.3, 1.0, uDissolve);
}
void emit(vec3 worldPos, vec3 col, float a) {
  vec4 mv = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, uSize * uScale / -mv.z);
  vColor = col;
  vAlpha = a;
}
`;

const FS = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  if (vAlpha < 0.01) discard;
  gl_FragColor = vec4(vColor * vAlpha, 1.0);
}
`;

function pointMaterial(vertexShader, own, { dense = true, dissolve = true } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uScale: shared.uScale,
      uGain: dense ? shared.uGain : { value: 1 },
      uDissolve: dissolve ? shared.uDissolve : { value: 0 },
      uSize: { value: 0.05 },
      uOpacity: { value: 1 },
      ...own,
    },
    vertexShader: COMMON + vertexShader,
    fragmentShader: FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// 通用点：按 aOrder 顺序“画”出来（uProgress），笔尖处更亮（uTip）
const GENERIC_VS = /* glsl */ `
attribute vec3 color;
attribute float aOrder;
attribute vec3 aSeed;
uniform float uProgress, uTip, uFall, uTwinkle, uSparkle;
void main() {
  vec3 p = position;
  float a = uOpacity * uGain * step(aOrder, uProgress);
  a *= 1.0 + uTip * 3.0 * (1.0 - smoothstep(0.0, 0.02, uProgress - aOrder));
  if (uFall > 0.5) {
    float sp = 0.16 + aSeed.y * 0.22;
    p.y = mod(p.y - uTime * sp, 12.0) - 1.0;
    p.x += sin(uTime * 0.5 + aSeed.x * 30.0) * 0.5;
    p.z += cos(uTime * 0.4 + aSeed.z * 30.0) * 0.5;
  }
  if (uTwinkle > 0.0) {
    float tw = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.8 + aSeed.z * 1.6) + aSeed.x * 50.0));
    a *= mix(1.0, tw, uTwinkle);
  }
  if (uSparkle > 0.0) {
    // 大部分时间暗着，偶尔“叮”地亮一下
    float f = pow(0.5 + 0.5 * sin(uTime * (2.0 + aSeed.z * 4.0) + aSeed.x * 80.0), 12.0);
    a *= mix(1.0, 0.2 + 1.6 * f, uSparkle);
  }
  vec4 w = modelMatrix * vec4(p, 1.0);
  w.xyz += dissolveOffset(aSeed);
  a *= dissolveAlpha(aSeed);
  emit(w.xyz, color, a);
}
`;

function genericPoints(pts, opts, rand) {
  const n = pts.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const ord = new Float32Array(n);
  const seed = new Float32Array(n * 3);
  pts.forEach((q, i) => {
    pos.set(q.p, i * 3);
    col.set(q.c, i * 3);
    ord[i] = q.o ?? 0;
    seed.set([rand(), rand(), rand()], i * 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aOrder', new THREE.BufferAttribute(ord, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  const m = pointMaterial(
    GENERIC_VS,
    {
      uProgress: { value: 1 },
      uTip: { value: opts.tip ?? 0 },
      uFall: { value: opts.fall ?? 0 },
      uTwinkle: { value: opts.twinkle ?? 0 },
      uSparkle: { value: opts.sparkle ?? 0 },
    },
    opts,
  );
  m.uniforms.uSize.value = opts.size ?? 0.05;
  m.uniforms.uOpacity.value = opts.opacity ?? 1;
  const obj = new THREE.Points(g, m);
  obj.frustumCulled = false;
  return obj;
}

// ---------- 开场：光点聚成文字，再落到地面 ----------
const INTRO_VS = /* glsl */ `
attribute vec3 aText;
attribute vec3 aGround;
attribute vec3 aSeed;
uniform float uIn, uOut;
void main() {
  float ein = easeInOut(clamp((uIn - aSeed.x * 0.45) / 0.55, 0.0, 1.0));
  vec3 p = mix(position, aText, ein);
  p += vec3(sin(uTime * 1.4 + aSeed.y * 20.0), cos(uTime * 1.2 + aSeed.z * 20.0), 0.0) * 0.012 * ein;

  float eo = easeInOut(clamp((uOut - aSeed.y * 0.4) / 0.6, 0.0, 1.0));
  vec3 q = mix(p, aGround, eo);
  q.y += sin(eo * 3.14159) * (0.3 + aSeed.z * 0.9);

  vec3 gold = vec3(1.2, 0.95, 0.6);
  vec3 cool = vec3(0.85, 0.9, 1.0);
  vec3 col = mix(cool, gold, ein) * (0.8 + 0.25 * sin(uTime * 2.0 + aSeed.x * 40.0 + aText.x * 2.0));
  float a = uOpacity * uGain * (0.2 + 0.8 * ein) * (1.0 - eo) * smoothstep(0.0, 0.2, uIn - aSeed.x * 0.3);
  emit(q, col, a);
}
`;

function textTargets(rand) {
  const W = 512;
  const H = 300;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // 笔画要粗：字符画大约 110 列，细衬线体的笔画只有一格宽，读不出来
  const heavy = '"Arial Black", "Helvetica Neue", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.font = `900 124px ${heavy}`;
  ctx.fillText('MERRY', W / 2, 78, W - 16);
  ctx.font = `900 76px ${heavy}`;
  ctx.fillText('CHRISTMAS', W / 2, 186, W - 16);
  ctx.font = `700 34px ${heavy}`;
  ctx.fillText('✦ 2026 ✦', W / 2, 264);
  const data = ctx.getImageData(0, 0, W, H).data;
  const out = [];
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      if (data[(y * W + x) * 4] > 128 && rand() < 0.85) {
        out.push([(x / W - 0.5) * 4.9, 3.7 + (0.5 - y / H) * 2.9, (rand() - 0.5) * 0.12]);
      }
    }
  }
  return out;
}

function buildIntro(rand) {
  const targets = textTargets(rand);
  const n = targets.length;
  const pos = new Float32Array(n * 3);
  const text = new Float32Array(n * 3);
  const ground = new Float32Array(n * 3);
  const seed = new Float32Array(n * 3);
  targets.forEach((t, i) => {
    pos.set([(rand() - 0.5) * 16, -1 + rand() * 11, -5 + rand() * 8], i * 3);
    text.set(t, i * 3);
    const R = (1 + Math.floor(rand() * 9)) * 0.75;
    const th = rand() * Math.PI * 2;
    ground.set([Math.cos(th) * R, 0, Math.sin(th) * R], i * 3);
    seed.set([rand(), rand(), rand()], i * 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aText', new THREE.BufferAttribute(text, 3));
  g.setAttribute('aGround', new THREE.BufferAttribute(ground, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  const m = pointMaterial(INTRO_VS, { uIn: { value: 0 }, uOut: { value: 0 } }, { dissolve: false });
  m.uniforms.uSize.value = 0.045;
  m.uniforms.uOpacity.value = 0.9;
  const obj = new THREE.Points(g, m);
  obj.frustumCulled = false;
  return obj;
}

// ---------- 实心树（主角） ----------
// 每层是一个圆锥，底边做成参差的枝梢，并带一点明暗噪声，避免整片太平。
function buildTreeMesh(rand, clip) {
  const group = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0x2f9a4c, vertexColors: true, clippingPlanes: [clip], transparent: true, side: THREE.DoubleSide });
  TIERS.forEach((t, ti) => {
    const geo = new THREE.ConeGeometry(t.r, t.h, 72, 12, true);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const u = (y + t.h / 2) / t.h; // 0 底 → 1 顶
      const th = Math.atan2(z, x);
      // 越靠近底边越参差，像一簇簇松针
      const edge = Math.pow(1 - u, 2); // 只有靠近底边的一圈参差，往上很快收平
      // 只用整数频率的正弦：接缝两侧（θ=0 和 2π）偏移完全相同，网格不会裂开
      const jag = edge * (0.16 * Math.sin(th * 11 + ti) + 0.08 * Math.sin(th * 27 + ti * 3) + 0.05 * Math.sin(th * 53 + ti * 7));
      pos.setX(i, x * (1 + jag));
      pos.setZ(i, z * (1 + jag));
      pos.setY(i, y - edge * (0.12 + 0.1 * Math.sin(th * 11 + ti)));
      // 分层感（原片每层下面都有一道暗影）：
      // 上半截被上一层枝叶罩住 → 压暗；最下沿的枝梢迎光 → 提亮
      const isTop = ti === TIERS.length - 1;
      const shadow = isTop ? 1 : 1 - 0.95 * smooth(0.22, 0.7, u);
      const rim = 1 + 0.45 * (1 - smooth(0.0, 0.2, u));
      const v = (0.82 + 0.18 * (0.5 + 0.5 * Math.sin(th * 37 + u * 13 + ti))) * shadow * rim; // 同样用周期函数，接缝处不出色差
      colors.set([v, v, v], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = t.y0 + t.h / 2;
    group.add(mesh);
  });
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.32, 0.75, 16),
    new THREE.MeshLambertMaterial({ color: 0x6b4426, clippingPlanes: [clip], transparent: true }),
  );
  trunk.position.y = 0.35;
  group.add(trunk);
  return { group, materials: [mat, trunk.material] };
}

// 消散用的萤火虫：平时隐藏，挥手时从树面飞起
const DUST_VS = /* glsl */ `
attribute vec3 color;
attribute vec3 aSeed;
void main() {
  float a = uOpacity * uGain * smoothstep(0.0, 0.12, uDissolve) * dissolveAlpha(aSeed);
  vec4 w = modelMatrix * vec4(position, 1.0);
  w.xyz += dissolveOffset(aSeed);
  emit(w.xyz, color, a);
}
`;

function buildDust(rand) {
  const n = 9000;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const seed = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = TIERS[Math.floor(rand() * TIERS.length)];
    const u = 1 - Math.sqrt(rand());
    const th = rand() * Math.PI * 2;
    const r = t.r * (1 - u);
    pos.set([Math.cos(th) * r, t.y0 + u * t.h, Math.sin(th) * r], i * 3);
    const warm = rand() < 0.3;
    col.set(warm ? [1.1, 0.85, 0.45] : [0.3, 0.85, 0.45], i * 3);
    seed.set([rand(), rand(), rand()], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  const m = pointMaterial(DUST_VS, {});
  m.uniforms.uSize.value = 0.04;
  m.uniforms.uOpacity.value = 0.3; // 太亮会叠成一棵发白的“幽灵树”
  const obj = new THREE.Points(g, m);
  obj.frustumCulled = false;
  return obj;
}

// 金线：一笔画的笔
function buildThread(rand) {
  const pts = [];
  const N = 3600;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const [x, y, z] = threadAt(t, 0.02);
    pts.push({ p: [x, y + (rand() - 0.5) * 0.02, z], c: [1.3, 0.95, 0.5], o: t });
  }
  return genericPoints(pts, { size: 0.04, opacity: 0.6, tip: 1 }, rand);
}

// 彩带：沿螺旋的一条彩虹色管子（原视频里一圈圈的彩色条带）
// 彩带路径：斜着缠（在螺旋基础上，高度随角度起伏，原片的彩带是一圈圈斜绕的）
function garlandAt(t, out = 0) {
  const th = t * THREAD_TURNS * Math.PI * 2;
  const y = THREAD_Y0 + 0.15 + t * (TREE_TOP - THREAD_Y0 - 0.45) + 0.2 * Math.sin(th + 0.8);
  const r = treeRadiusAt(y) + 0.12 + out;
  return [Math.cos(th) * r, y, Math.sin(th) * r];
}

// 彩带上一闪一闪的亮点，像金属拉花
function buildTinsel(rand) {
  const pts = [];
  for (let k = 0; k < 900; k++) {
    const t = rand();
    const [x, y, z] = garlandAt(t, 0.06);
    const c = rand() < 0.5 ? [1.6, 1.5, 1.3] : [1.6, 1.2, 0.6];
    pts.push({ p: [x + (rand() - 0.5) * 0.1, y + (rand() - 0.5) * 0.1, z + (rand() - 0.5) * 0.1], c, o: t });
  }
  return genericPoints(pts, { size: 0.045, opacity: 1, sparkle: 1 }, rand);
}

function buildGarland(clip) {
  const N = 420;
  const pts = [];
  for (let k = 0; k <= N; k++) pts.push(new THREE.Vector3(...garlandAt(k / N)));
  const curve = new THREE.CatmullRomCurve3(pts);
  const tubular = 900;
  const radial = 6;
  const geo = new THREE.TubeGeometry(curve, tubular, 0.15, radial, false); // 粗一点，是“带”不是“线”
  const colors = new Float32Array(geo.attributes.position.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i <= tubular; i++) {
    c.setHSL((i / tubular) * 3.5 % 1, 0.95, 0.5);
    for (let j = 0; j <= radial; j++) colors.set([c.r, c.g, c.b], (i * (radial + 1) + j) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // 彩带“一半自发光、一半受光”：迎光侧鲜亮，背光侧暗一些但不断开；
  // 自发光乘上顶点颜色（Lambert 默认的自发光是纯色，会把彩虹冲成白色）
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    color: new THREE.Color(1.2, 1.2, 1.2),
    emissive: 0xffffff,
    emissiveIntensity: 0.25, // 自发光弱一些，背光侧会隐进黑暗里
    clippingPlanes: [clip],
    transparent: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 totalEmissiveRadiance = emissive;',
      'vec3 totalEmissiveRadiance = emissive * vColor;',
    );
  };
  patchShow(mat, null);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.indexCount = geo.index.count;
  mesh.userData.perRing = radial * 6;
  return mesh;
}

// 彩球：小红球随树一起出现；比心后再挂上一批大的彩色球
function buildBaubles(rand) {
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  const make = (count, size, palette, perTier) => {
    const list = [];
    let n = 0;
    for (let ti = TIERS.length - 1; ti >= 0; ti--) {
      const t = TIERS[ti];
      const c = perTier[ti];
      for (let k = 0; k < c; k++) {
        // 挂在每层下沿的枝梢上，最显眼
        const y = t.y0 + 0.03 + rand() * 0.14 * t.h;
        const th = ti * 1.3 + (k / c) * Math.PI * 2 + (rand() - 0.5) * 0.5;
        const r = treeRadiusAt(y) + size * 0.55;
        const color = palette[n % palette.length];
        const mesh = new THREE.Mesh(
          sphere,
          new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.55, transparent: true }),
        );
        mesh.visible = false;
        list.push({ mesh, base: new THREE.Vector3(Math.cos(th) * r, y, Math.sin(th) * r), size });
        n++;
        if (list.length >= count) return list;
      }
    }
    return list;
  };
  const berries = make(36, 0.14, [0xe8302a, 0xd42424, 0xf0a030], [9, 8, 7, 5, 4, 3]);
  const big = make(26, 0.19, [0xffc93c, 0x4f86ff, 0xe8e8f0, 0xff6fa8, 0xb05cff, 0xff5a3c], [7, 6, 5, 4, 3, 1]);
  return { berries, big };
}

// 地面：印着同心圆的卡其色圆盘，有清楚的外沿（原片是一块圆盘，不是铺满的地板）
function ringTexture() {
  const s = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  // 深色底 + 13 道偏灰的卡其色细虚线环：比树暗，不抢视线
  ctx.fillStyle = '#12110e';
  ctx.fillRect(0, 0, s, s);
  for (let k = 13; k >= 1; k--) {
    const R = (k / 13.6) * (s / 2);
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, R, 0, Math.PI * 2);
    ctx.lineWidth = s * 0.011; // 细一点：近处的环会被透视放大，太粗就成了大色块
    ctx.strokeStyle = k % 2 ? '#cdb888' : '#93825e';
    ctx.setLineDash([s * 0.12, s * 0.04]);
    ctx.stroke();
  }
  // 外沿：一圈连续的实线，让圆盘有边界
  ctx.setLineDash([]);
  ctx.lineWidth = s * 0.014;
  ctx.strokeStyle = '#c2b089';
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s / 2 - s * 0.01, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

function buildGround() {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(8, 128), // 留出边界：圆盘之外是夜色
    // 地面环纹自发光一部分，不靠灯光也能看清
    new THREE.MeshLambertMaterial({ map: ringTexture(), emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0, transparent: true, opacity: 0 }),
  );
  mesh.material.emissiveMap = mesh.material.map;
  mesh.material.emissiveIntensity = 0.45;
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function buildStars(rand) {
  const pts = [];
  for (let k = 0; k < 700; k++) {
    const th = rand() * Math.PI * 2;
    const R = 26 + rand() * 14;
    const v = 0.4 + rand() * 0.6;
    pts.push({ p: [Math.cos(th) * R * 0.9, -2 + rand() * 30, -Math.abs(Math.sin(th)) * R - 4], c: [v, v, v * 1.05] });
  }
  return genericPoints(pts, { size: 0.12, opacity: 0.8, twinkle: 1, dissolve: false, dense: false }, rand);
}

function buildSnow(rand) {
  const pts = [];
  for (let k = 0; k < 420; k++) pts.push({ p: [(rand() - 0.5) * 12, rand() * 12, -4 + rand() * 10], c: [1, 1, 1] });
  return genericPoints(pts, { size: 0.05, opacity: 0, fall: 1, twinkle: 0.3, dissolve: false, dense: false }, rand);
}

// 星星：先用光线描出五角星，再亮起带十字光芒的星光
function buildStarOutline(rand) {
  const verts = [];
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const R = i % 2 === 0 ? 0.24 : 0.1;
    verts.push([Math.cos(a) * R, Math.sin(a) * R]);
  }
  let total = 0;
  const segs = [];
  for (let i = 0; i < 10; i++) {
    const [a, b] = [verts[i], verts[i + 1]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ a, b, len, start: total });
    total += len;
  }
  const pts = [];
  for (const s of segs) {
    const n = Math.ceil(s.len / 0.006);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push({ p: [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t, 0], c: [1.4, 1.15, 0.6], o: (s.start + s.len * t) / total });
    }
  }
  const obj = genericPoints(pts, { size: 0.04, opacity: 1.2, tip: 1 }, rand);
  obj.position.set(0, TREE_TOP + 0.3, 0);
  return obj;
}

function starTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  // 小而亮的核 + 细长的十字光芒（两头渐隐）+ 很淡的斜向光芒，参照原片
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.045);
  g.addColorStop(0, 'rgba(255,255,240,1)');
  g.addColorStop(0.5, 'rgba(255,230,170,0.6)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const ray = (angle, len, width, alpha) => {
    ctx.save();
    ctx.translate(s / 2, s / 2);
    ctx.rotate(angle);
    const lg = ctx.createLinearGradient(-len, 0, len, 0);
    // 光芒大部分长度都保持亮度，只在末端收掉；否则大半截太暗，转成字符时会消失
    lg.addColorStop(0, 'rgba(255,235,190,0)');
    lg.addColorStop(0.18, `rgba(255,240,200,${alpha * 0.55})`);
    lg.addColorStop(0.5, `rgba(255,245,215,${alpha})`);
    lg.addColorStop(0.82, `rgba(255,240,200,${alpha * 0.55})`);
    lg.addColorStop(1, 'rgba(255,235,190,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(-len, -width / 2, len * 2, width);
    ctx.restore();
  };
  // 光芒至少一个字符格宽，否则字符画采样时会被漏掉
  // 星芒宽度要约等于一个字符格：星星先按“一格一像素”渲染，比一格还细的光芒缩小时会被平均掉、看不见
  ray(0, s / 2, s * 0.085, 1);
  ray(Math.PI / 2, s * 0.32, s * 0.085, 1); // 竖向短一些，避免像根天线
  // 八芒星：斜向四道比横竖短一些、淡一些
  ray(Math.PI / 4, s * 0.25, s * 0.07, 0.7);
  ray(-Math.PI / 4, s * 0.25, s * 0.07, 0.7);
  return new THREE.CanvasTexture(c);
}

// 原片里右前方有一个显眼的大红礼盒，其他几个小一些
const GIFTS = [
  // 主角：右前方的大红礼盒（原片里最显眼的那个），放在树冠外沿之外，俯视时不被挡住
  { x: 1.35, z: 3.35, w: 1.1, h: 1.15, d: 0.95, c: 0xd2353a, rb: 0xf2d16b },
  { x: -1.45, z: 3.1, w: 0.8, h: 0.7, d: 0.7, c: 0x3d6fd8, rb: 0xf0f0f0 },
  { x: 0.0, z: 3.75, w: 0.7, h: 0.5, d: 0.6, c: 0x2fa05a, rb: 0xe94b3c },
  { x: -2.7, z: 2.0, w: 0.6, h: 0.6, d: 0.6, c: 0xe0b040, rb: 0xb05cff },
  { x: 2.85, z: 1.9, w: 0.6, h: 0.7, d: 0.6, c: 0xd04a8a, rb: 0xffffff },
];

function buildGifts() {
  const group = new THREE.Group();
  const items = GIFTS.map((d) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(d.w, d.h, d.d), new THREE.MeshLambertMaterial({ color: d.c, emissive: d.c, emissiveIntensity: 0.25 }));
    const rmat = new THREE.MeshLambertMaterial({ color: d.rb, emissive: d.rb, emissiveIntensity: 0.3 });
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(d.w + 0.02, d.h + 0.02, 0.12), rmat);
    const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.12, d.h + 0.02, d.d + 0.02), rmat);
    const bow = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), rmat);
    bow.position.y = d.h / 2 + 0.06;
    g.add(body, r1, r2, bow);
    g.position.set(d.x, d.h / 2, d.z);
    g.rotation.y = (d.x * 0.7) % 0.6;
    g.visible = false;
    group.add(g);
    return { g, d };
  });
  return { group, items };
}

// ---------- 灯光秀：一道光波从树底扫到树顶 ----------
// 所有参与的材质共用这两个 uniform：uShowY 光波当前高度，uShowAmp 强度（0 = 关）
export const show = { uShowY: { value: -10 }, uShowAmp: { value: 0 } };

// 给 Lambert 材质打补丁：光波经过的高度自发光变强。tint 为 null 时用顶点颜色（彩带）
function patchShow(mat, tint) {
  const prev = mat.onBeforeCompile;
  // 补丁代码文本一样、参数不同：必须给不同的缓存键，否则 three.js 会把两种材质编译成同一个着色器
  mat.customProgramCacheKey = () => `show-${tint ? tint.join(',') : 'vcolor'}`;
  mat.onBeforeCompile = (shader, r) => {
    if (prev) prev(shader, r);
    shader.uniforms.uShowY = show.uShowY;
    shader.uniforms.uShowAmp = show.uShowAmp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vShowY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShowY = (modelMatrix * vec4(position, 1.0)).y;');
    const add = tint
      ? `totalEmissiveRadiance += vec3(${tint.join(',')}) * band;`
      : 'totalEmissiveRadiance += emissive * vColor * band * 4.0;';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uShowY;\nuniform float uShowAmp;\nvarying float vShowY;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\nfloat band = uShowAmp * exp(-pow((vShowY - uShowY) * 1.4, 2.0));\n${add}`,
      );
  };
}

// ---------- 烟花：升空的尾迹 → 炸开 → 带重力飘落 ----------
const FW_MAX = 6; // 同时最多几朵
const FW_POINTS = 200; // 每朵多少颗（太多会糊成实心球）
const FIREWORK_VS = /* glsl */ `
attribute float aBurst;
attribute vec3 aDir;
attribute vec3 aSeed;
uniform float uStart[${FW_MAX}];
uniform vec3 uCenter[${FW_MAX}];
uniform float uHue[${FW_MAX}];
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
void main() {
  int i = int(aBurst + 0.5);
  float t = uTime - uStart[i];
  vec3 c = uCenter[i];
  float rise = 0.9;
  vec3 p = c;
  vec3 col = vec3(1.0);
  float a = 0.0;
  if (t > 0.0 && t < rise) {
    // 升空：只用一小部分点画尾迹
    float k = 1.0 - pow(1.0 - t / rise, 2.0);
    float lag = aSeed.y * 0.25;
    p = mix(vec3(c.x, 0.6, c.z), c, max(0.0, k - lag));
    col = vec3(1.3, 1.05, 0.7);
    a = step(aSeed.x, 0.1) * (1.0 - lag * 3.0);
  } else if (t >= rise && t < rise + 3.0) {
    float u = t - rise;
    float speed = 1.7 * (0.75 + 0.25 * aSeed.y); // 速度差小一点，炸开是一圈壳而不是实心球
    p = c + aDir * (1.0 - exp(-u * 2.4)) * speed + vec3(0.0, -0.32 * u * u, 0.0);
    col = hsv2rgb(vec3(fract(uHue[i] + (aSeed.z - 0.5) * 0.08), 0.75, 1.3));
    col = mix(vec3(1.4), col, smoothstep(0.0, 0.35, u)); // 刚炸开是白的
    float flicker = 0.65 + 0.35 * sin(uTime * 25.0 + aSeed.x * 60.0);
    a = (1.0 - smoothstep(1.0, 3.0, u)) * mix(1.0, flicker, smoothstep(0.8, 1.6, u));
  }
  emit(p, col, a * uOpacity);
}
`;

function buildFireworks(rand) {
  const n = FW_MAX * FW_POINTS;
  const burst = new Float32Array(n);
  const dir = new Float32Array(n * 3);
  const seed = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    burst[i] = Math.floor(i / FW_POINTS);
    // 球面上均匀分布的方向
    const zz = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - zz * zz);
    dir.set([Math.cos(a) * r, zz, Math.sin(a) * r], i * 3);
    seed.set([rand(), rand(), rand()], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aBurst', new THREE.BufferAttribute(burst, 1));
  g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  const m = pointMaterial(
    FIREWORK_VS,
    {
      uStart: { value: new Array(FW_MAX).fill(-100) },
      uCenter: { value: Array.from({ length: FW_MAX }, () => new THREE.Vector3()) },
      uHue: { value: new Array(FW_MAX).fill(0) },
    },
    { dense: false, dissolve: false },
  );
  m.uniforms.uSize.value = 0.06;
  m.uniforms.uOpacity.value = 1.2;
  const obj = new THREE.Points(g, m);
  obj.frustumCulled = false;
  let next = 0;
  // 放一轮：3 朵，错开 0.35 秒，在树后方的夜空里
  obj.userData.launch = (now) => {
    for (let k = 0; k < 3; k++) {
      const u = m.uniforms;
      u.uStart.value[next] = now + k * 0.35;
      // 左右交替、避开正中，不压住树顶的星星
      const side = (next % 2 ? 1 : -1) * (1.5 + Math.random() * 2.2);
      u.uCenter.value[next].set(side, 6.3 + Math.random() * 1.6, -4 - Math.random() * 2.5);
      u.uHue.value[next] = Math.random();
      next = (next + 1) % FW_MAX;
    }
  };
  return obj;
}

// ---------- 组装 ----------
export function buildWorld() {
  const rand = mulberry32(20261225);
  const scene = new THREE.Scene();

  // 金线画到哪里，实心树就显现到哪里
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), -1);

  const treeGroup = new THREE.Group();
  scene.add(treeGroup);
  const tree = buildTreeMesh(rand, clip);
  const dust = buildDust(rand);
  const thread = buildThread(rand);
  const garland = buildGarland(clip);
  const tinsel = buildTinsel(rand);
  const baubles = buildBaubles(rand);
  treeGroup.add(tree.group, dust, thread, garland, tinsel, ...baubles.berries.map((b) => b.mesh), ...baubles.big.map((b) => b.mesh));

  const ground = buildGround();
  const stars = buildStars(rand);
  const snow = buildSnow(rand);
  const intro = buildIntro(rand);
  const starOutline = buildStarOutline(rand);
  const fireworks = buildFireworks(rand);
  scene.add(ground, stars, snow, intro, starOutline, fireworks);
  patchShow(tree.materials[0], [0.45, 0.9, 0.55]); // 光波扫过时树也亮一圈

  const starGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: starTexture(), color: 0xffe2a8, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }),
  );
  starGlow.position.copy(starOutline.position);
  starGlow.scale.setScalar(3.2); // 光芒比星星本体长，但不能长成“天线”
  starGlow.material.color.setRGB(2.1, 1.9, 1.45); // 够亮才不会被字符画暗部阈值吃掉；核心又略低于光晕阈值，不会糊成一团
  scene.add(starGlow);

  const gifts = buildGifts();
  scene.add(gifts.group);

  // 光从左上前方来：左边亮、右边暗，这是字符画有立体感的关键
  scene.add(new THREE.AmbientLight(0xffffff, 0.08)); // 背光面只留一层很暗的小点（原片右半边几乎是黑的）
  const key = new THREE.DirectionalLight(0xffffff, 4.6);
  key.position.set(-9, 5.5, 2);
  scene.add(key);
  // 不加右侧补光：两边各打一盏会在树中间留下一道暗谷，看起来像缺了一块

  const meshFade = [...tree.materials, garland.material, ground.material];

  const updateBaubles = (list, progress, dissolve, t) => {
    const N = list.length;
    list.forEach(({ mesh, base, size }, i) => {
      const p = Math.min(1, Math.max(0, (progress - (i / N) * 0.8) / 0.2));
      mesh.visible = p > 0 && dissolve < 0.95;
      if (!mesh.visible) return;
      const s = size * Math.max(0, easeOutBack(p));
      mesh.scale.setScalar(s);
      mesh.position.set(base.x, base.y + 0.3 * (1 - easeOutCubic(p)) + Math.sin(t * 1.5 + i) * 0.01, base.z);
      mesh.material.opacity = 1 - smooth(0, 0.45, dissolve);
    });
  };

  function update(S, t) {
    shared.uTime.value = t;
    shared.uDissolve.value = S.dissolve;

    // 自转 + 手掌拨动的角度
    treeGroup.rotation.y = t * 0.15 + S.spin;

    intro.material.uniforms.uIn.value = S.introIn;
    intro.material.uniforms.uOut.value = S.introOut;
    intro.visible = S.introOut < 1 && S.introIn > 0;

    // 地面由中心向外铺开
    const gs = easeOutCubic(Math.min(1, S.ground));
    ground.visible = S.ground > 0;
    ground.scale.setScalar(Math.max(0.001, gs));

    // 实心树：金线画到的高度以下才显示
    const front = S.draw >= 1 ? 99 : threadAt(S.draw)[1] + 0.05;
    clip.constant = S.draw > 0 ? front : -1;
    tree.group.visible = S.draw > 0;

    thread.visible = S.draw > 0;
    thread.material.uniforms.uProgress.value = S.draw;
    thread.material.uniforms.uTip.value = S.draw < 1 ? 1 : 0;
    thread.material.uniforms.uOpacity.value = 0.6 * (1 - smooth(0, 1, S.afterDraw));

    // 彩带按管子顺序一段段“缠”上去
    garland.visible = S.garland > 0;
    const rings = Math.floor(S.garland * (garland.userData.indexCount / garland.userData.perRing));
    garland.geometry.setDrawRange(0, rings * garland.userData.perRing);
    garland.material.emissiveIntensity = 0.22 + 0.06 * Math.sin(t * 3);
    tinsel.visible = S.garland > 0;
    tinsel.material.uniforms.uProgress.value = S.garland;

    // 灯光秀：光波 1.6 秒从树底扫到树顶，最后星星爆亮
    const st = S.showT;
    const on = st >= 0 && st < 2.6;
    show.uShowAmp.value = on ? 1 - smooth(1.8, 2.6, st) : 0;
    show.uShowY.value = -0.5 + (Math.min(st, 1.6) / 1.6) * (TREE_TOP + 1.2);
    updateBaubles(baubles.berries, S.afterDraw, S.dissolve, t);
    updateBaubles(baubles.big, S.orn, S.dissolve, t);
    for (const b of [...baubles.berries, ...baubles.big]) {
      const band = on ? show.uShowAmp.value * Math.exp(-Math.pow((b.base.y - show.uShowY.value) * 1.4, 2)) : 0;
      b.mesh.material.emissiveIntensity = 0.55 + band * 2.5;
    }

    starOutline.visible = S.star > 0;
    starOutline.material.uniforms.uProgress.value = Math.min(1, S.star / 0.7);
    starOutline.material.uniforms.uTip.value = S.star < 0.7 ? 1 : 0;
    // 描完后轮廓退到背后，让位给星光
    starOutline.material.uniforms.uOpacity.value = 1.2 - 1.0 * smooth(0.7, 1, S.star); // 描完后几乎隐去，只留星芒
    const burst = on ? smooth(1.3, 1.7, st) * (1 - smooth(1.9, 2.6, st)) : 0; // 灯光秀结尾星星爆亮
    // 闪烁：慢呼吸 + 偶尔一下快闪；光芒轻轻左右摆
    const twinkle = 0.8 + 0.12 * Math.sin(t * 1.6) + 0.3 * Math.pow(0.5 + 0.5 * Math.sin(t * 3.7), 8);
    starGlow.material.opacity = Math.min(1, smooth(0.65, 1, S.star) * (twinkle + burst)) * (1 - S.dissolve);
    starGlow.scale.setScalar(3.2 * (1 + 0.6 * burst) * (1 + 0.05 * Math.sin(t * 2.3)));
    starGlow.material.rotation = Math.sin(t * 0.5) * 0.12;

    snow.material.uniforms.uOpacity.value = S.snow * 0.8;
    snow.visible = S.snow > 0.01;

    // 挥手：实心部分很快淡掉，萤火虫从树面飞起
    const fade = 1 - smooth(0, 0.4, S.dissolve);
    for (const m of meshFade) m.opacity = fade;
    ground.material.opacity = Math.min(1, S.ground * 1.5) * fade;
    dust.visible = S.dissolve > 0;

    gifts.items.forEach(({ g, d }, i) => {
      const lt = S.giftsT - i * 0.35;
      g.visible = S.giftsT >= 0 && lt > 0 && S.dissolve < 0.4;
      if (!g.visible) return;
      const p = easeOutCubic(Math.min(1, lt / 1.2));
      g.position.y = d.h / 2 + 0.9 * (1 - p);
      g.scale.setScalar(0.75 + 0.25 * p);
    });
  }

  return { scene, update, launchFireworks: () => fireworks.userData.launch(shared.uTime.value) };
}
