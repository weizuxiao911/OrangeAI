---
name: h5-game-build
description: 用单文件 HTML 构建可玩的 H5 小游戏（Canvas 2D / DOM / Three.js），覆盖架构、输入、循环、对象池、音效、HUD、暂停结算与质量清单。用户要做 H5 游戏、网页小游戏、复刻经典玩法或优化游戏手感时使用。
---

# Skill: H5 游戏制作

交付物永远是**一个 HTML 文件**：内联 CSS、JS 和素材，双击就能玩，离线可用。

## 结构模板

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<title>游戏名</title>
<style>/* HUD、overlay、触屏按钮 */</style>
</head>
<body>
<canvas id="game"></canvas>
<div id="hud">…</div>
<div id="overlay">开始 / 暂停 / 结算</div>
<script>/* 游戏 */</script>
</body>
</html>
```

## 核心架构

- 状态机：`menu | playing | paused | over`，所有界面由状态驱动。
- 主循环：`requestAnimationFrame`，`dt = min((now - last) / 1000, 0.05)`，物理用固定步长或 dt 上限。
- 输入层：键盘（WASD / 方向键 / 空格）、触屏（滑动 + 虚拟按键）、失焦自动暂停。
- 对象池：子弹、障碍、粒子预分配，避免运行中频繁创建。
- 计分与存档：分数、最高分（`localStorage`）、连击。
- 音效：WebAudio 合成，默认静音开关可切换；首次交互后再创建 AudioContext。
- HUD 与 overlay 用 DOM，游戏画面用 canvas。

## 玩法模板

- **跑酷 / 躲避**：三车道、障碍行、速度随距离增长、金币弧线。
- **平台跳跃**：重力、跳跃缓冲、土狼时间、镜头跟随、关卡数据数组。
- **射击**：玩家、敌机波次、弹幕池、道具、Boss。
- **消除 / 三消**：网格、交换、匹配消除、连锁、下落。
- **点击 / 休闲（跳一跳类）**：蓄力、判定、连续命中加成。

## 经典复刻

- 保留原作核心手感：加速度、判定盒、无敌帧、难度曲线。
- **不复用原作素材**：图形 canvas 绘制或内联 SVG，音效用 WebAudio 合成，名字和界面自己设计。
- 马里奥 → 横版跳跃；坦克大战 → 网格坦克 + 砖块；跳一跳 → 蓄力跳跃；街头快打 → 横版清版格斗。

## 质量清单（交付前逐条过）

1. 打开即玩：无外网依赖，无 console 报错。
2. 键盘与触屏都能操作；移动端不滚动、不缩放。
3. 开始、暂停（P/Esc）、重开、结算完整。
4. 难度随时间增长，有最高分记录。
5. 音效可开关，且不阻塞加载。
6. 帧率稳定：对象池 + 粒子上限，长局不退化。
7. 失焦/切页自动暂停。
8. 已用无头浏览器实际跑过：能开始、分数变化、失败后能重开。

## 自测方法

```bash
# 用本机 Chrome 无头打开并检查报错
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --dump-dom "file://$PWD/game.html" | head
```

需要交互验证时，用 CDP 驱动本机 Chrome 写一次性脚本（放 `.tmp/`），完成后删除脚本与临时文件。

## 反模式

- 引用 CDN（three.js、字体、图片）导致离线白屏。
- 用 `setInterval` 做物理循环。
- 不做 dt 上限，切页回来后角色瞬移。
- 只做画面不做失败/重开。
- 触屏按钮不做 `touch-action: none`，滑动时页面跟着滚。
