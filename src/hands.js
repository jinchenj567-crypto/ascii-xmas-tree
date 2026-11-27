// 摄像头 + MediaPipe HandLandmarker + 手部骨架绘制
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const BASE = import.meta.env.BASE_URL;
const REMOTE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play();
}

async function localModelUrl() {
  const url = `${BASE}models/hand_landmarker.task`;
  try {
    const res = await fetch(url, { method: 'HEAD' });
    const type = res.headers.get('content-type') || '';
    if (res.ok && !type.includes('text/html')) return url;
  } catch {
    /* 本地没有就用远程 */
  }
  return null;
}

export async function createLandmarker() {
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}mediapipe/wasm`);
  const local = await localModelUrl();
  const models = local ? [local, REMOTE_MODEL] : [REMOTE_MODEL];
  let lastErr;
  for (const modelAssetPath of models) {
    for (const delegate of ['GPU', 'CPU']) {
      try {
        return await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw lastErr;
}

const CONNECTIONS = HandLandmarker.HAND_CONNECTIONS;

// 视频是 object-fit: cover 且镜像显示，骨架要用同样的变换
export function drawHands(canvas, video, hands) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!hands.length || !video.videoWidth) return;

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const s = Math.max(W / vw, H / vh);
  const ox = (W - vw * s) / 2;
  const oy = (H - vh * s) / 2;
  const px = (p) => [ox + (1 - p.x) * vw * s, oy + p.y * vh * s];

  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.fillStyle = '#fff';
  for (const lm of hands) {
    ctx.beginPath();
    for (const { start, end } of CONNECTIONS) {
      const [x1, y1] = px(lm[start]);
      const [x2, y2] = px(lm[end]);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    for (const p of lm) {
      const [x, y] = px(p);
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
