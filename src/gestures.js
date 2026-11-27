// 把 MediaPipe 的 21 个关键点归类成几种手势，并做防抖和挥手检测。
const TIPS = [8, 12, 16, 20];
const PIPS = [6, 10, 14, 18];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function fingersUp(lm) {
  const w = lm[0];
  return TIPS.map((t, i) => dist(lm[t], w) > dist(lm[PIPS[i]], w) * 1.12);
}

// 大拇指竖起来：指尖离食指根够远，并且明显在拇指根上方（画面 y 向下）
function thumbUp(lm) {
  const size = dist(lm[0], lm[9]);
  return dist(lm[4], lm[5]) > size * 0.55 && lm[4].y < lm[2].y - size * 0.25 && lm[4].y < lm[5].y;
}

export function classifyHand(lm) {
  const [i, m, r, p] = fingersUp(lm);
  const n = [i, m, r, p].filter(Boolean).length;
  if (n >= 3 && m && r) return 'open';
  if (i && m && !r && !p) return 'victory';
  if (i && !m && !r && !p) return 'point';
  if (n === 0) return thumbUp(lm) ? 'thumbsUp' : 'fist';
  return 'other';
}

// hands: 关键点数组的数组
export function classifyFrame(hands) {
  if (!hands.length) return 'none';
  if (hands.length >= 2) {
    const [a, b] = hands;
    const scale = (dist(a[0], a[9]) + dist(b[0], b[9])) / 2;
    const idxGap = dist(a[8], b[8]);
    const thumbGap = dist(a[4], b[4]);
    const indexAboveThumb = (a[8].y + b[8].y) / 2 < (a[4].y + b[4].y) / 2;
    if (idxGap < scale * 0.6 && thumbGap < scale * 0.7 && indexAboveThumb) return 'heart';
    const ca = classifyHand(a);
    const cb = classifyHand(b);
    if (ca === 'open' && cb === 'open') return 'twoOpen';
    for (const g of ['victory', 'thumbsUp', 'point', 'fist', 'open']) if (ca === g || cb === g) return g;
    return 'other';
  }
  return classifyHand(hands[0]);
}

export const LABELS = {
  none: '未检测到手',
  other: '…',
  open: '✋ 张开手掌',
  point: '☝️ 竖食指',
  fist: '✊ 握拳',
  twoOpen: '🙌 双手张开',
  heart: '🫶 比心',
  victory: '✌️ 剪刀手',
  thumbsUp: '👍 点赞',
};

export class GestureTracker {
  // hold：同一个手势要保持多久才算数（毫秒）。界面上的进度圆环就按它来填满。
  constructor(hold = 550) {
    this.hold = hold;
    this.raw = 'none';
    this.since = 0;
    this.stable = 'none';
    this.hist = [];
  }

  // 返回 { stable, raw, progress: 当前手势保持进度 0..1, fired: 刚稳定下来的新手势 | null, wave }
  update(raw, now, wristX) {
    if (raw !== this.raw) {
      this.raw = raw;
      this.since = now;
    }
    let fired = null;
    if (raw !== this.stable && now - this.since > this.hold) {
      this.stable = raw;
      fired = raw;
    }

    let wave = false;
    if (wristX != null && (raw === 'open' || raw === 'other')) this.hist.push({ t: now, x: wristX });
    else this.hist.length = 0;
    this.hist = this.hist.filter((h) => now - h.t < 1200);
    if (this.hist.length > 6) {
      let changes = 0;
      let dir = 0;
      let anchor = this.hist[0].x;
      let lo = 1;
      let hi = 0;
      for (const h of this.hist) {
        lo = Math.min(lo, h.x);
        hi = Math.max(hi, h.x);
        const dx = h.x - anchor;
        if (Math.abs(dx) > 0.035) {
          const s = Math.sign(dx);
          if (dir !== 0 && s !== dir) changes++;
          dir = s;
          anchor = h.x;
        }
      }
      // 要来回 3 次且幅度够大才算挥手：慢慢左右移动手掌是在转树，不能误判成清空
      if (changes >= 3 && hi - lo > 0.15) {
        wave = true;
        this.hist.length = 0;
      }
    }
    const progress = raw === this.stable ? 1 : Math.min(1, (now - this.since) / this.hold);
    return { stable: this.stable, raw, progress, fired, wave };
  }
}
