import * as THREE from 'three';
import { AsciiRenderer } from './ascii.js';
import { buildWorld, shared } from './scene.js';
import { GestureTracker, classifyFrame, LABELS } from './gestures.js';
import { startCamera, createLandmarker, drawHands } from './hands.js';
import { drawFx } from './fx.js';

THREE.ColorManagement.enabled = false;

const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
const glCanvas = $('gl');
const stageEl = $('stage');
const fxCanvas = $('fx');
const camEl = $('cam');

// ---------- 渲染 ----------
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: false, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.localClippingEnabled = true; // 金线画到哪，树显现到哪
const ascii = new AsciiRenderer(renderer);
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
const world = buildWorld();
const bufSize = new THREE.Vector2();
const densityBtn = $('density');

// 颗粒大小：按画面横向大约多少格来定（原视频约 110 格），和屏幕大小无关
const DENSITY = [
  { name: '原片', cols: 110 },
  { name: '中', cols: 85 },
  { name: '粗', cols: 66 },
];
const DENSITY_KEY = 'ascii-xmas-density-v2';
let density = 0;
try {
  const saved = localStorage.getItem(DENSITY_KEY);
  if (saved !== null && DENSITY[Number(saved)]) density = Number(saved);
} catch {
  /* 无痕模式等情况下读不到，用默认 */
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  renderer.setPixelRatio(dpr);
  renderer.setSize(stageEl.clientWidth, stageEl.clientHeight, false);
  renderer.getDrawingBufferSize(bufSize);
  ascii.setSize(bufSize.x, bufSize.y, DENSITY[density].cols);
  camera.aspect = ascii.aspect;
  // 竖屏更窄时加大竖向视角，保证横向能装下整棵树（参考画面宽高比约 0.7）
  const REF_ASPECT = 0.64; // 竖屏时树占满约八成五宽度，格子才够用来表现分层细节，又不被裁边
  const halfV = Math.tan((19 * Math.PI) / 180);
  camera.fov = camera.aspect < REF_ASPECT ? (2 * Math.atan((halfV * REF_ASPECT) / camera.aspect) * 180) / Math.PI : 38;
  camera.updateProjectionMatrix();
  densityBtn.textContent = `颗粒：${DENSITY[density].name}`;
  shared.uScale.value = ascii.rows / (2 * Math.tan((camera.fov * Math.PI) / 360));
  // 格子越少，每格叠的点越多：按格子数归一化亮度（参考：手机竖屏约 100×95 格）
  shared.uGain.value = Math.min(4, Math.max(0.06, (ascii.cols * ascii.rows) / (100 * 95)));
}
function cycleDensity() {
  density = (density + 1) % DENSITY.length;
  try {
    localStorage.setItem(DENSITY_KEY, String(density));
  } catch {
    /* 存不了就只在本次生效 */
  }
  resize();
}

densityBtn.addEventListener('click', cycleDensity);
window.addEventListener('resize', resize);
resize();

// ---------- 状态机 ----------
// idle（开场文字）→ ground（文字落成地面）→ forming（金线画树）→ tree（星星/彩带/礼物/彩球/雪）
function freshState(now = 0) {
  return {
    stage: 'idle',
    introIn: 0,
    introOut: 0,
    introOutTarget: 0,
    ground: 0,
    draw: 0,
    afterDraw: 0,
    treeDone: false,
    star: 0,
    starTarget: 0,
    starDoneAt: 0,
    garland: 0,
    giftsT: -1,
    orn: 0,
    ornTarget: 0,
    snow: 0,
    snowTarget: 0,
    showT: -1, // 灯光秀进行了多少秒，-1 = 没在放
    spin: 0, // 手掌拨动累计的转角
    spinVel: 0,
    dissolve: 0,
    resetting: false,
    cooldownUntil: now + 1200,
  };
}
const S = freshState();

function onGesture(g, now) {
  if (S.resetting) return;
  switch (g) {
    case 'open':
      if (S.stage === 'idle' && now > S.cooldownUntil && S.introIn > 0.6) {
        S.stage = 'ground';
        S.introOutTarget = 1;
      }
      break;
    case 'point':
      if (S.treeDone && S.starTarget === 0) S.starTarget = 1;
      break;
    case 'twoOpen':
      if (S.treeDone && S.giftsT < 0) S.giftsT = 0;
      break;
    case 'heart':
      if (S.treeDone) S.ornTarget = 1;
      break;
    case 'fist':
      if (S.treeDone) S.snowTarget = 1;
      break;
    case 'victory':
      if (S.treeDone) world.launchFireworks();
      break;
    case 'thumbsUp':
      if (S.treeDone && S.showT < 0) S.showT = 0;
      break;
    default:
  }
}

function onWave() {
  if (S.stage !== 'idle' && !S.resetting) S.resetting = true;
}

const approach = (v, target, rate, dt) => (v < target ? Math.min(target, v + rate * dt) : Math.max(target, v - rate * dt));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

function step(dt, now, stable, tipSpeed) {
  if (S.resetting) {
    S.dissolve = Math.min(1, S.dissolve + dt * 0.4);
    S.snowTarget = 0;
    if (S.dissolve >= 1) Object.assign(S, freshState(now));
  }

  // 开场：文字自动聚合；张手后落到地面
  S.introIn = approach(S.introIn, 1, 0.3, dt);
  S.introOut = approach(S.introOut, S.introOutTarget, 0.33, dt);
  if (S.introOut > 0.4) S.ground = approach(S.ground, 1, 0.45, dt);

  if (S.stage === 'ground' && S.ground > 0.8) S.stage = 'forming';
  // 光线一笔画轮廓（约 7 秒），绿色跟在后面晕开
  if (S.stage === 'forming') {
    S.draw = Math.min(1, S.draw + dt * 0.145);
    if (S.draw >= 1) {
      S.stage = 'tree';
      S.treeDone = true;
    }
  }
  if (S.treeDone) S.afterDraw = Math.min(1, S.afterDraw + dt * 0.5);

  const prevStar = S.star;
  S.star = approach(S.star, S.starTarget, 0.55, dt);
  if (prevStar < 1 && S.star >= 1) S.starDoneAt = now;

  // 星星亮起后彩带自动一圈圈缠上（约 6 秒）；竖着食指晃动能缠得更快
  if (S.star >= 1 && now - S.starDoneAt > 400) {
    const boost = stable === 'point' ? tipSpeed * 0.6 : 0;
    S.garland = Math.min(1, S.garland + dt * (0.17 + boost));
  }

  if (S.giftsT >= 0) S.giftsT += dt;

  // 挂饰从树顶往下一个个挂上去（约 4 秒）
  S.orn = approach(S.orn, S.ornTarget, 0.25, dt);

  S.snow = approach(S.snow, S.snowTarget, 0.35, dt);

  if (S.showT >= 0) {
    S.showT += dt;
    if (S.showT > 2.6) S.showT = -1;
  }

  // 手掌拨动树：松手后带惯性慢慢停下
  if (!spinDriven) {
    S.spin += S.spinVel * dt;
    S.spinVel *= Math.exp(-dt * 1.4);
  }
}

function hintText() {
  if (S.resetting) return '清空中…';
  if (S.stage === 'idle') return S.introIn < 0.6 ? '' : '✋ 张开手掌，开始';
  if (!S.treeDone) return '正在一笔一笔画树…';
  if (S.starTarget === 0) return '☝️ 竖起食指，画一颗星星';
  if (S.garland < 1) return S.star >= 1 ? '彩带缠绕中…（晃动食指会更快）' : '星星点亮中…';
  if (S.giftsT < 0) return '🙌 双手张开，放上礼物';
  if (S.ornTarget === 0) return '🫶 双手比心，挂上彩球';
  if (S.snowTarget === 0) return '✊ 握拳，让雪慢慢落下';
  return '✌️ 放烟花 · 👍 灯光秀 · 🖐 左右移动转树 · 👋 挥手重来';
}

// 开场镜头离文字近一点，地面出现后慢慢拉远；之后一直有很轻的手持感晃动
function updateCamera(t) {
  const k = ease(Math.min(1, S.ground));
  const sx = Math.sin(t * 0.23) * 0.25;
  const sy = Math.sin(t * 0.31 + 1.0) * 0.08;
  // 原片机位偏高、略俯视：地面是一大片宽椭圆，占画面下方约三分之一
  camera.position.set(sx, 3.6 + 2.0 * k + sy, 11.2 + 4.4 * k);
  camera.lookAt(0, 3.6 - 0.75 * k, 0);
}

// ---------- 输入：摄像头 + 键盘模拟 ----------
const tracker = new GestureTracker(550);
let landmarker = null;
let hands = [];
let lastVideoTime = -1;
let lastDetect = 0;
let lastTip = null;
let tipSpeed = 0;

const sim = { gesture: null, until: 0, spin: 0, spinUntil: 0 };
const KEYMAP = { 1: 'open', 2: 'point', 3: 'twoOpen', 4: 'heart', 5: 'fist', 7: 'victory', 8: 'thumbsUp' };
window.addEventListener('keydown', (e) => {
  const now = performance.now();
  const k = e.key.toLowerCase();
  if (KEYMAP[k] || k === '6' || k === 'r') stopDemo();
  if (KEYMAP[k]) {
    sim.gesture = KEYMAP[k];
    sim.until = now + (k === '2' ? 4000 : 900);
  } else if (k === '6') {
    onWave();
  } else if (k === 'arrowleft' || k === 'arrowright') {
    // 键盘模拟手掌拨树
    stopDemo();
    sim.spin = k === 'arrowleft' ? -3 : 3;
    sim.spinUntil = now + 350;
  } else if (k === 'd') {
    cycleDensity();
  } else if (k === 'r') {
    Object.assign(S, freshState(now));
  }
});

function detect(now) {
  if (!landmarker || video.readyState < 2) return;
  if (now - lastDetect < 55 || video.currentTime === lastVideoTime) return;
  lastDetect = now;
  lastVideoTime = video.currentTime;
  try {
    hands = landmarker.detectForVideo(video, now).landmarks || [];
  } catch {
    hands = [];
  }
}

// ---------- 手势反馈 ----------
const ICONS = { open: '✋', point: '☝️', twoOpen: '🙌', heart: '🫶', fist: '✊', victory: '✌️', thumbsUp: '👍' };

// 这个手势现在做了有没有用：只有“有用”的手势才显示进度圆环，避免乱闪
function actionable(g, now) {
  if (S.resetting) return false;
  switch (g) {
    case 'open': return S.stage === 'idle' && now > S.cooldownUntil && S.introIn > 0.6;
    case 'point': return S.treeDone && S.starTarget === 0;
    case 'twoOpen': return S.treeDone && S.giftsT < 0;
    case 'heart': return S.treeDone && S.ornTarget === 0;
    case 'fist': return S.treeDone && S.snowTarget === 0;
    case 'victory': return S.treeDone;
    case 'thumbsUp': return S.treeDone && S.showT < 0;
    default: return false;
  }
}

// 手在舞台上的位置（画面是镜像的，所以 x 取反）
const palm = (lm) => ({ x: 1 - lm[9].x, y: lm[9].y });

// 单手张开、树已画好时：手掌左右移动直接拨动树（不需要等进度圆环）
let spinDriven = false;
let lastPalmX = null;
function updateSpin(dt, raw) {
  const simSpin = sim.spin && performance.now() < sim.spinUntil;
  if (simSpin) {
    spinDriven = true;
    S.spin += sim.spin * dt;
    S.spinVel = sim.spin;
    return;
  }
  const canSpin = S.treeDone && !S.resetting && hands.length === 1 && raw === 'open';
  if (!canSpin) {
    spinDriven = false;
    lastPalmX = null;
    return;
  }
  const x = palm(hands[0]).x;
  if (lastPalmX !== null) {
    const dx = x - lastPalmX;
    S.spin += dx * 7; // 手从画面一边移到另一边 ≈ 转一圈多
    S.spinVel = S.spinVel * 0.6 + ((dx * 7) / Math.max(dt, 1e-3)) * 0.4;
  }
  lastPalmX = x;
  spinDriven = true;
}
let flash = null; // { g, at, x, y }

function gestureFx(now, raw, progress, fired) {
  const cursors = hands.map(palm);
  let x = 0.5;
  let y = 0.72;
  if (cursors.length === 1) ({ x, y } = cursors[0]);
  else if (cursors.length >= 2) {
    x = (cursors[0].x + cursors[1].x) / 2;
    y = (cursors[0].y + cursors[1].y) / 2;
  }
  if (fired && ICONS[fired]) flash = { g: fired, at: now, x, y };

  let ring = null;
  if (flash && now - flash.at < 450) {
    ring = { x: flash.x, y: flash.y, p: 1, icon: ICONS[flash.g], flash: (now - flash.at) / 450 };
  } else if (ICONS[raw] && progress < 1 && actionable(raw, now)) {
    ring = { x, y, p: progress, icon: ICONS[raw], flash: 0 };
  }
  drawFx(fxCanvas, { cursors, ring });
}

// ---------- 主循环 ----------
const gestureEl = $('gesture');
const hintEl = $('hint');
// 文案没变就不碰 DOM，避免每帧重排
const setText = (el, s) => {
  if (el.textContent !== s) el.textContent = s;
};

let prev = performance.now();
const t0 = prev;

function frame(now) {
  const dt = Math.min(0.05, (now - prev) / 1000);
  prev = now;

  detect(now);
  let raw = classifyFrame(hands);
  let wristX = hands[0] ? hands[0][0].x : null;

  const pointing = hands.find((lm) => lm[8].y < lm[6].y) || hands[0];
  if (pointing) {
    const tip = pointing[8];
    if (lastTip) tipSpeed = tipSpeed * 0.8 + 0.2 * (Math.hypot(tip.x - lastTip.x, tip.y - lastTip.y) / Math.max(dt, 1e-3));
    lastTip = { x: tip.x, y: tip.y };
  } else {
    lastTip = null;
    tipSpeed *= 0.8;
  }

  if (sim.gesture && now < sim.until) {
    raw = sim.gesture;
    wristX = null;
    if (raw === 'point') tipSpeed = 0.5;
  } else if (sim.gesture) {
    sim.gesture = null;
  }

  const { stable, progress, fired, wave } = tracker.update(raw, now, wristX);
  const firedUseful = fired && actionable(fired, now);
  if (fired) onGesture(fired, now);
  if (wave) onWave();

  updateSpin(dt, raw);
  step(dt, now, stable, tipSpeed);
  updateCamera((now - t0) / 1000);
  world.update(S, (now - t0) / 1000);
  ascii.render(world.scene, camera);
  drawHands(overlay, video, hands);
  gestureFx(now, raw, progress, firedUseful ? fired : null);

  setText(gestureEl, LABELS[stable] || stable);
  setText(hintEl, hintText());

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- 启动 ----------
const status = (s) => ($('status').textContent = s);

$('btn-cam').addEventListener('click', async () => {
  $('start').classList.add('hidden');
  status('正在开启摄像头…');
  try {
    await startCamera(video);
    camEl.classList.add('on'); // 右上角画中画
  } catch (e) {
    status('摄像头不可用（需要 HTTPS 或授权），可用键盘 1–6 体验');
    console.error(e);
    return;
  }
  status('加载手势模型…');
  try {
    landmarker = await createLandmarker();
    status('手势识别已就绪');
    setTimeout(() => status(''), 2500);
  } catch (e) {
    status('手势模型加载失败，可用键盘 1–6 体验');
    console.error(e);
  }
});

// 演示：按顺序自动“做”一遍所有手势，循环播放（手机上没有键盘，也没开摄像头时用）
let demoToken = 0;
let demoOn = false;
function stopDemo() {
  demoToken++;
  if (demoOn) {
    demoOn = false;
    status('键盘：1 张手 2 食指 3 双手 4 比心 5 握拳 6 挥手 7 剪刀手 8 点赞 ←→ 转树 R 重置');
  }
}
async function runDemo() {
  const token = ++demoToken;
  demoOn = true;
  const alive = () => token === demoToken;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (cond) => {
    while (alive() && !cond()) await wait(250);
    return alive();
  };
  const hold = (g, ms) => {
    if (g === 'spin') {
      sim.spin = 2.6;
      sim.spinUntil = performance.now() + ms;
      return;
    }
    sim.gesture = g;
    sim.until = performance.now() + ms;
  };
  while (alive()) {
    if (!(await waitFor(() => S.stage === 'idle' && S.introIn >= 1 && performance.now() > S.cooldownUntil))) return;
    await wait(1200);
    hold('open', 900);
    if (!(await waitFor(() => S.treeDone))) return;
    const steps = [
      ['point', 7000, 7600],
      ['twoOpen', 900, 2600],
      ['heart', 900, 4800],
      ['fist', 900, 3500],
      ['victory', 900, 3200],
      ['thumbsUp', 900, 3000],
      ['spin', 1500, 3000],
      ['victory', 900, 3500],
    ];
    for (const [g, holdMs, after] of steps) {
      if (!alive()) return;
      hold(g, holdMs);
      await wait(after);
    }
    if (!alive()) return;
    onWave();
    await wait(1000);
  }
}

$('btn-demo').addEventListener('click', () => {
  $('start').classList.add('hidden');
  status('演示中 · 电脑上可按数字键自己操作');
  runDemo();
});

// 调试用（仅开发环境）
if (import.meta.env.DEV) window.__xmas = { S, sim, onGesture, onWave, renderer, ascii, world, camera, runDemo, stopDemo };

// 开发用：?shot=tree 直接跳到装饰完成的画面，便于截图对比（仅开发环境）
if (import.meta.env.DEV) {
  const shot = new URLSearchParams(location.search).get('shot');
  if (shot) {
    $('start').classList.add('hidden');
    const done = { introIn: 1, introOut: 1, introOutTarget: 1, ground: 1, draw: 1, afterDraw: 1, stage: 'tree', treeDone: true };
    const deco = { star: 1, starTarget: 1, garland: 1, giftsT: 5, orn: 1, ornTarget: 1 };
    if (shot === 'tree') Object.assign(S, done, deco);
    if (shot === 'bare') Object.assign(S, done);
  }
}
