// 字符画后处理：先把 3D 场景渲染到“每格一像素”的低分辨率缓冲，
// 再在全屏着色器里按亮度挑字符、按颜色上色。
//
// 清晰度关键：
// 1. 字符不用系统字体（缩到几像素宽必糊），而是手工设计的 3×3 点阵，按设备像素整数倍放大；
// 2. 格子用 gl_FragCoord 计算，严格对齐物理像素；
// 3. 不做向邻格扩散的柔光，只在本格内铺一层极淡的底色。
import * as THREE from 'three';

// 按亮度从低到高：同一种形状（居中的小方块）由小变大，不混用不同形状。
// 原视频是一颗颗大小不同的小方点，纹理才干净；混用三角、横线等形状会显得乱。
const GLYPHS = [
  ['....', '....', '....'],
  ['....', '.##.', '....'],
  ['.##.', '.##.', '....'],
  ['####', '####', '....'],
  ['####', '####', '####'],
];
const GW = 4;
const GH = 3;

function makeGlyphAtlas() {
  const n = GLYPHS.length;
  const w = GW * n;
  const data = new Uint8Array(w * GH * 4);
  GLYPHS.forEach((rows, gi) => {
    rows.forEach((row, ry) => {
      const y = GH - 1 - ry; // 纹理第 0 行在底部
      for (let x = 0; x < GW; x++) {
        const on = row[x] === '#' ? 255 : 0;
        const i = (y * w + gi * GW + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = on;
        data[i + 3] = 255;
      }
    });
  });
  const tex = new THREE.DataTexture(data, w, GH, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tGlyphs;
uniform vec2 uGrid;   // 格子数
uniform vec2 uCell;   // 每格设备像素
uniform vec2 uPx;     // 点阵一个点 = 横/纵各几个设备像素
uniform float uN;
uniform vec3 uBg;

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 cell = floor(fc / uCell);
  vec2 inCell = fc - cell * uCell;

  vec3 c = texture2D(tScene, (cell + 0.5) / uGrid).rgb;
  float b = max(c.r, max(c.g, c.b));
  // 近似线性 + 伽马 > 1：暗部只剩小点或空着，亮部才是大点——明暗对比靠这一步
  float bt = clamp(b / 1.1, 0.0, 1.0);
  float idx = floor(clamp(pow(bt, 1.3) * 1.08, 0.0, 0.999) * uN);

  // 点阵居中，四周留缝
  vec2 off = floor((uCell - vec2(4.0, 3.0) * uPx) * 0.5);
  vec2 g = floor((inCell - off) / uPx);
  float m = 0.0;
  if (g.x >= 0.0 && g.x < 4.0 && g.y >= 0.0 && g.y < 3.0) {
    m = texture2D(tGlyphs, vec2((idx * 4.0 + g.x + 0.5) / (4.0 * uN), (g.y + 0.5) / 3.0)).r;
  }

  // 用真实颜色（不再归一化到满饱和），暗处就是暗的；再轻微去饱和，接近原片的柔和色调
  vec3 cc = c / (1.0 + 0.3 * b) * 1.6;
  float lum = dot(cc, vec3(0.3, 0.55, 0.15));
  vec3 col = cc;
  col = mix(col, vec3(lum * 1.1), smoothstep(1.3, 2.2, b) * 0.3); // 只有最亮的一小块略偏白
  gl_FragColor = vec4(uBg + col * m, 1.0);
}
`;

export class AsciiRenderer {
  constructor(renderer) {
    this.renderer = renderer;
    this.target = new THREE.WebGLRenderTarget(2, 2, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      type: THREE.HalfFloatType,
    });
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.target.texture },
        tGlyphs: { value: makeGlyphAtlas() },
        uGrid: { value: new THREE.Vector2(2, 2) },
        uCell: { value: new THREE.Vector2(4, 6) },
        uPx: { value: new THREE.Vector2(1, 1) },
        uN: { value: GLYPHS.length },
        uBg: { value: new THREE.Color(0.075, 0.082, 0.105) },
      },
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.quadScene = new THREE.Scene();
    this.quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material));
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.cols = 2;
    this.rows = 2;
    this.aspect = 1;
  }

  // devW/devH：画布的设备像素尺寸；targetCols：横向想要多少格（原片约 110）
  // 格子宽高取整数设备像素，点阵一个点 = uPx 个设备像素，保证和物理像素对齐、不糊
  setSize(devW, devH, targetCols) {
    const cw = Math.max(3, Math.round(devW / targetCols));
    const ch = Math.round(cw * 1.55);
    // 横纵分开取整：点阵约占格子宽度七成、高度四成。
    // 只用一个整数倍时，手机格子（7×11 设备像素）里点阵只有 4×3，树会显得又小又暗。
    const pxX = Math.max(1, Math.round((cw * 0.7) / 4));
    const pxY = Math.max(1, Math.round((ch * 0.45) / 3));
    this.cols = Math.ceil(devW / cw);
    this.rows = Math.ceil(devH / ch);
    this.aspect = (this.cols * cw) / (this.rows * ch);
    this.target.setSize(this.cols, this.rows);
    const u = this.material.uniforms;
    u.uGrid.value.set(this.cols, this.rows);
    u.uCell.value.set(cw, ch);
    u.uPx.value.set(pxX, pxY);
  }

  render(scene, camera) {
    const r = this.renderer;
    r.setRenderTarget(this.target);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(scene, camera);
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
