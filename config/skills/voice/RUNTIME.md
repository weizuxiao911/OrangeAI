# 语音播报：运行时策略

- TTS 不是默认能力：不默认启用，也不默认给每条回复配音。
- 只有用户明确说「播报」「读出来」「语音」，或定时提醒场景，才使用 `voice` 技能（`skills/voice/scripts/say.sh`）。
- **先探测再决定**：调用前跑 `scripts/say.sh --check`（毫秒级，不加载模型）。
  - `ready=true` → 直接合成播报，**不要提安装、5.3G、下载、磁盘占用，也不要再让用户确认**。
  - `ready=false` → 才说明未安装；安装前问用户一次，不装则用 `--fallback` 走系统 `say`，不反复劝。
- 默认女性温柔音色（gentle）、语速 1.0；用户指定语气或语速时以用户为准。
- 档位默认 `auto`：优先 `full`，只装了 `small` 时自动用 `small`，不会误报未就绪。
- TTS 资产跨版本共享：统一走 `config/common/assets.sh` 的 `asset_resolve tts`，按 `CHENGZI_TTS_HOME` → 共享登记 `~/.config/橙子AI/assets/tts` → 默认资产根/数据根 → 当前目录或配置根向上的 `.data/tts` 查找。解析到可用目录会写共享登记，之后从任何工作目录都能找到；`say.sh --check` 的 `tts_home` 显示实际位置。
- 自定义安装位置：设置 `CHENGZI_TTS_HOME=/path/to/tts`，或运行 `scripts/setup.sh --share /path/to/tts` 写入共享登记；之后所有版本都从该位置读取。
- 其他技能要复用 TTS 时，不要 source 本技能的 `env.sh`，也不要写死路径：用 `config/common/assets.sh`（shell）或 `config/common/assets.py`（Python）按 kind 解析，见 `config/common/README.md`。ASR、ffmpeg、模型权重等公共能力同样按 kind 注册。
- 音频输出到当前会话的 `.tmp/`，生成后播放；不要写到 `/tmp`、用户主目录或其他项目。
- 合成成本：RTF 1.5–1.8，冷启动 5–45 秒，峰值内存约 6G；长文本先压成 2–3 句摘要再播。
