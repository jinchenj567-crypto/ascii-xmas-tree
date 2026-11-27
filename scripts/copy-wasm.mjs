// 把 MediaPipe 的 wasm 运行时复制到 public/，让页面不依赖外网 CDN
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const dst = join(root, 'public', 'mediapipe', 'wasm');
if (!existsSync(src)) {
  console.error('找不到 MediaPipe wasm，请先 npm install');
  process.exit(1);
}
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
console.log('MediaPipe wasm ->', dst);
