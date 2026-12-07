## 橙子AI v0.2.3（macOS arm64）

修复 0.2.2 发布后用户反馈的三个交互与兼容问题。

### 修复

- **工作区打开绝对路径文件**：`revealPath` / `load` / `absoluteFromRelative` 统一先把落在工作目录内的绝对路径剥掉根前缀，不再把根目录拼两次导致 `Path not found` 与文件预览 404。
- **Windows「选择工作目录」失败**：`ensureGitRepository` 原写死 bash 脚本，Windows 默认 shell 为 PowerShell 时全部 `ParserError`。新增 `platform` 检测（读 `/health`），按平台选用等价的 PowerShell 脚本或原 bash 脚本。
- **输入法合成期间按 Enter 误触发提交**：所有文本输入框（新建文件/目录、重命名、标题编辑、目录路径、API 密钥、授权码、@提及/斜杠命令菜单等 11 处）统一加 `!event.isComposing` 守卫，中文输入法选字按 Enter 不再误提交。

完整提交记录见 [Full Changelog](https://github.com/weizuxiao911/OrangeAI/commits/macos-arm64-v0.2.3)。
