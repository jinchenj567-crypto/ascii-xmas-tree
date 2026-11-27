// 画面上的手势反馈：手的位置画一个小光标；做出有效手势时，外圈圆环随保持时间填满，
// 填满即触发，并闪一下。画在舞台上方的一层透明画布里，不进字符画。

const GOLD = '233, 196, 106';

export function drawFx(canvas, { cursors, ring }) {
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

  // 手部光标：一个小亮点 + 细圈
  for (const c of cursors) {
    const x = c.x * W;
    const y = c.y * H;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (!ring) return;
  const x = ring.x * W;
  const y = ring.y * H;
  const R = 26;
  // 底圈
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath();
  ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.stroke();
  // 进度
  ctx.strokeStyle = `rgba(${GOLD}, ${ring.flash ? 1 - ring.flash * 0.6 : 0.95})`;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(x, y, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ring.p);
  ctx.stroke();
  // 触发瞬间向外扩散的一圈
  if (ring.flash) {
    ctx.strokeStyle = `rgba(${GOLD}, ${0.7 * (1 - ring.flash)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, R + 18 * ring.flash, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 手势图标
  ctx.font = '18px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ring.icon, x, y + 1);
}
