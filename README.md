# ascii-xmas-tree · 字符圣诞树

手势控制的 3D 圣诞树，最终画面是彩色字符画。three.js + MediaPipe HandLandmarker，竖屏网页。

## 运行

```powershell
python E:\AI-Projects\_workflow-tools\scripts\workflow.py run --project E:\AI-Projects\ascii-xmas-tree -- npm.cmd run dev
```

打开 http://localhost:5180 。`predev` 会把 MediaPipe 的 wasm 复制到 `public/mediapipe/wasm`。
手势模型放在本地 `public/models/hand_landmarker.task`（7.8MB，2026-11-28 从 MediaPipe 官方地址下载，SHA256 `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1`），国内网络也能加载；本地文件缺失时才回退到 Google 地址。

## 流程

视觉参照原视频：实心、带光照的模型（光从左上来，左亮右暗）转成字符画，横向约 110 格。开场文字和“金线画树”是自己加的动画。

| 手势 | 键盘 | 效果 |
|---|---|---|
| 页面打开 | — | 光点聚成 MERRY CHRISTMAS |
| ✋ 张开手掌 | 1 | 文字落到地面，米色同心圆地面铺开；金线从树底一圈圈往上画，实心的树跟着在下面显现，小红果随之出现 |
| ☝️ 竖食指 | 2 | 光线描出五角星再亮起，随后彩虹彩带自动一圈圈缠上（晃动食指更快） |
| 🙌 双手张开 | 3 | 礼物轻轻落下 |
| 🫶 双手比心 | 4 | 彩色大彩球从树顶往下一个个挂上 |
| ✊ 握拳 | 5 | 雪慢慢落下 |
| 👋 挥手 | 6 | 光点像萤火虫一样飘走，回到开场 |
| ✌️ 剪刀手 | 7 | 树后夜空放一轮烟花（3 朵），可以反复放 |
| 👍 点赞 | 8 | 灯光秀：一道光波从树底扫到树顶，彩带、彩球依次亮起，最后星星爆亮 |
| 🖐 单手张开左右移动 | ← → | 拨动树转圈，松手后带惯性慢慢停下 |

画面布局：树占满全屏，摄像头开启后在右上角小窗显示；做出有效手势时，手的位置会出现进度圆环，保持约 0.5 秒填满即触发。

挥手要快速来回 3 次才会清空，慢慢左右移动手掌是在转树。

R 立即重置，D 或右上角按钮切换颗粒大小（原片 / 中 / 粗）。

开始界面的「看演示」会自动按顺序播放全部手势并循环（手机上没有键盘、或不开摄像头时用）；按任意数字键退出演示。

## 结构

- `src/ascii.js` 字符画后处理：场景先渲染到“每格一像素”的低分辨率缓冲，再按亮度挑 3×5 点阵字符（对齐物理像素，保证清晰）
- `src/scene.js` 场景：实心光照的树、彩带、彩球、地面、礼物（网格），以及开场文字、金线、雪、消散（点云）
- `src/gestures.js` 手势分类、防抖、挥手检测
- `src/hands.js` 摄像头、MediaPipe、骨架绘制
- `src/main.js` 状态机、镜头、主循环

## 截图对比（开发用）

开发模式下 `http://localhost:5180/?shot=tree` 直接跳到装饰完成的画面（`?shot=bare` 只有树）。用无头 Chrome 按手机分辨率截图：

```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --hide-scrollbars --window-size=500,1082 --force-device-scale-factor=2.34 --virtual-time-budget=6000 --screenshot=review\shot.png "http://localhost:5180/?shot=tree"
```

`review/` 里保存了各轮和原视频的并排对比图。

