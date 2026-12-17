# 作曲与声音

片子有没有声音，差别比任何动效都大。没有音乐的画面像草稿：同一刀，没声音显得突兀，有音符落下就显得是有意的。

**先找真实音乐。** 合成音乐永远是最后的退路。顺序：用户自己的曲子 → 环境里已有的音乐工具 → 免版权曲库（CC0 / CC BY，注明来源）→ 自己写的谱（交付时说明是合成的）。有真实音轨时，用 `scripts/encode.sh --bgm` 按小节边界循环铺满。

自己写谱时，按下面的方法。

## 1. 先定「世界」

从产品性格出发，不要让用户选（大多数人无法从名字判断音乐）。选完写进节奏单：世界 · 速度 · 编制 · 一个参照。

| 产品性格 | 合适的世界 | 避开 |
| --- | --- | --- |
| 精确、技术、开发者、基础设施 | 极简脉冲（Reich/Glass）· 极简 techno · drum and bass · chiptune | 抒情华尔兹、民谣 |
| 会思考的 AI、研究、模型 | 极简脉冲 · 电影感 · 环境玻璃感 · 极简 techno | funk、trap |
| 消费、社交、手机优先 | UK garage · amapiano · funk · 民谣 | 电影感、环境 |
| 温暖、人、故事、家庭 | 抒情钢琴与弦乐 · 民谣 · 爵士三重奏 · lo-fi | techno、trap |
| 平静、身心健康、隐私 | 环境玻璃感 · lo-fi · 抒情华尔兹 | drum and bass、trap |
| 热血、游戏、体育 | trap · drum and bass · synthwave · chiptune | 环境、爵士 |
| 高端、工艺、设计工具 | 爵士三重奏 · 极简脉冲 · 抒情钢琴 · UK garage | chiptune |
| 国风、文化传承 | 国风电子 · 抒情华尔兹配笛子/古筝 | — |

## 2. 标片子（spotting）

像音乐编辑一样，只列必须被音乐命中的瞬间，三到五个，不是每一刀：

1. **钩子**（第一格）· **转向**（换挡处）· **停顿**（屏息）· **落点/揭晓** · **LOGO**。
2. 其余剪辑顺着音乐流过去。
3. 定速度：平静 80~100，科技与活力 100~125。速度感更多来自剪辑与高频打击，而不是 BPM。
4. 数小节：`beats = seconds × bpm / 60`，把每段换成小节数，误差几个百分点内可以接受；宁可把一个 4/4 小节改成 3/4 或 2/4，也不要扭速度。

## 3. 写谱：ABC 记谱

谱面直接写在工程里（或 `score.abc`），这是可以长期复用的资产：

```abc
X:1
T:项目 · 发布提示音
M:4/4
L:1/8
Q:1/4=112
K:Dm
V:MEL inst=piano role=melody
!mp! d2 f2 a2 f2 | e2 d2 c4 | d2 f2 a2 c'2 | b2 a2 g4 |
!crescendo(! d2 f2 a2 f2 | e2 g2 b2 g2 | a4 z2 a2 !crescendo)! |
!mark:logo! [K:D] !f! [dfa]3 [dfa]3 [dfa]2 |
V:PAD inst=pad gain=0.6
!p! [D,,F,,A,,]8 | [C,,E,,G,,]8 | [D,,F,,A,,]8 | [B,,,D,,G,,]8 |
!mp! [D,,F,,A,,]8 | [C,,E,,G,,]8 | [D,,F,,A,,]8 |
[K:D] !f! [D,,F,,A,,]8 |
V:BAS inst=bass gain=0.9
!mp! D,,2 D,,2 A,,2 D,,2 | C,,2 C,,2 G,,2 C,,2 | D,,2 D,,2 A,,2 D,,2 | G,,2 G,,2 D,,2 G,,2 |
!mf! D,,2 D,,2 A,,2 D,,2 | C,,2 C,,2 G,,2 C,,2 | D,,4 A,,4 |
[K:D] !f! D,,8 |
V:DR inst=drums kit=pop
Z4 |
!mp! D,,2 ^F,,2 D,,2 ^F,,2 | D,,2 ^F,,2 D,,2 ^F,,2 |
!rise(! [^C,^F,,]^F,, [D,,^F,,]^F,, [^C,^F,,]^F,, [D,,^F,,]^F,, !rise)! |
!hit! [^C,D,,]8 |
```

语法要点：

1. 头部：`X T M L Q K`；`K:` 写调（`Dm` 小调、`D` 大调）。
2. `V:名字 inst=乐器 role=melody gain=0.8` 一条声部一行，后面接该声部的谱。
3. 音高：`C D E` 是中央八度，`c d e` 高八度，`C,` 低八度，`C'` 再高。
4. 时值：`2` 倍、`/2` 半、`3/2` 附点式；默认是 `L:`。
5. 休止 `z`，多小节休止 `Z4`（4 小节）。
6. 和弦 `[CEG]`，连音线 `-`，重复 `|: :|`，中途变调 `[K:G]`。
7. **每个声部每个小节都要写满**，所有声部长度一致。某一小节多一个八分音符，从那一小节起整个声部就错位了。

常用装饰：

| 装饰 | 作用 |
| --- | --- |
| `!pp!`…`!ff!` | 力度 |
| `!crescendo(! … !crescendo)!` / `!diminuendo(!…)!` | 渐强 / 渐弱 |
| `!accent!` 或 `>` | 重音 |
| `!fermata!` | 延长（约 1.8 倍） |
| `!rit(! … !rit)!` | 渐慢约 30% |
| `!mark:名字!` | 同步点，落在同名场景标签上 |
| `!hit!` | 揭晓：impact + 低频下沉 |
| `!rise(! … !rise)!` | 上升音效，在区间结束时落下 |
| `!filter(! … !filter)!` | 整个混音从闷到亮（build） |
| `!stop(! … !stop)!` | 磁带停转 |
| `!stutter(! … !stutter)!` | 节拍重复 |

乐器：`piano strings violins violas celli basses violin trem lowstr pizz stacc harp horn brass flute dizi erhu guzheng guitar uke rhodes epiano vibes marimba kalimba glock bell glass pad warmpad supersaw saw sqlead synpluck pluck chip tri clav bass synbass sub808 sinebass`；鼓 `inst=drums kit=pop|acoustic|808|cinematic|lofi|gated|chip|folk`，鼓点在 GM 位置：`C,,` 底鼓、`D,,` 军鼓、`^F,,` 闭镲、`^A,,` 开镲、`^C,` 吊镲、`A,,` 桶鼓。

## 4. 让谱子听起来是「写」的，而不是生成的

1. **动机**：三到四个音，属于这个产品，开头陈述，中段变形（换乐器、换和声、加快），结尾作为声音 LOGO 回来。
2. **声部各占音区**：旋律（一条线，高潮时可以八度加倍）、和声（pad 或钢琴，尽量少动）、脉冲（拨弦、跳弓、镲）、低音、鼓。不要两个声部在同一音区干不同的事。
3. **和声贴合品牌**：明亮人性 → 大调加 9 音、sus 和弦，IV–V–iii–vi，Lydian ♯4 制造奇观；温暖爵士 → ii–V–I、maj7/9；科技冷 → 小调 i–VI–III–VII、sus2、十六分音符固定音型；史诗 → 小调、低弦固定音型、铜管。
4. **抬升（lift）**：揭晓时整体升高一个全音（或转到关系大调），从前一音的属和弦进入。
5. **留白也是作曲**：drop 前那一小节是全片最重要的空小节。
6. **力度要会走**：进段渐强，峰值 `!ff!` 乐器最多，钩子比 drop 低一档。

## 5. 对片

1. 谱里的 `!mark:名字!` 对应画面时间轴里的 `scene:名字` 标签。
2. 每个标记之间的段落用「刚好让两端对齐」的速度演奏；某段被拉伸超过 8%，说明小节数错了，加减小节或把一小节改成 3/4。
3. 先有音乐再剪画面时，把场景切点放在小节线上；先有画面再配乐时，先数清每段秒数，再选小节数。

## 6. 电平与检验

1. 只有音乐：音乐 −18 LUFS，总线 −14 LUFS，峰值限到 −1.5 dBFS，切掉 30 Hz 以下。
2. 有人声旁白：音乐比人声低约 12 LU，每个字被压下去，2 kHz 附近挖一点。
3. 网页或演示文稿播放：−16 更舒服。
4. 你听不见，就量：分段 RMS（dB）必须符合能量曲线，钩子最低、drop 最高。

```sh
python3 scripts/abc_synth.py score.abc out.wav --rms    # 合成并打印每小节 RMS
ffmpeg -v error -i out.wav -lavfi "showspectrumpic=s=1600x400:legend=0:scale=log:fscale=log" spec.png
```

谱面图上竖条纹是打击点：它们是否落在画面落点上，是否挤在同一秒里？最后请用户听一遍：音色品味是用户的，你能保证的是同步、走势、平衡与电平。

## 7. 音效

1. 放在**真正落地的帧**，不是补间的起点（`back.out` 大约在 45% 处到位）。
2. 每一刀最多一个音效，不叠。
3. 密度跟着能量曲线走：钩子与停顿稀疏，蒙太奇里一刀一个。
4. 重复要有变化：四张卡就是四个不同声像的 thud，一排 chip 就是沿音阶上行的 pop。
5. 大时刻要留空间：印章、落版、关键数字前后一拍不要别的音。
