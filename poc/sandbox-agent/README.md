# sandbox-agent POC

验证阿里云智能体沙箱（极速版）可用性：创建沙箱 → 执行命令 → 写读文件 → 执行代码 → 释放。

背景与兼容边界见 `docs/智能体沙箱对接调研.md`。

## 配置

连接参数写在 `.env`（已被 `.gitignore` 忽略，不入库）：

```bash
cd poc/sandbox-agent
cp .env.example .env   # 已存在则直接编辑
```

| 变量 | 说明 |
| --- | --- |
| `E2B_API_KEY` | 控制台创建的 API Key，归属某个 Team |
| `E2B_API_URL` | `https://api.<region>.sandbox.aliyuncs.com` |
| `E2B_DOMAIN` | `<region>.sandbox.aliyuncs.com` |
| `SANDBOX_TEMPLATE` | 内置 `code-interpreter-v1` 或自定义模板 ID |

地域必须与开通服务、Key、模板一致。不要把 Key 写进代码、日志或提交记录。

## 运行

```bash
cd poc/sandbox-agent
bun install
bun run poc
```

预期输出依次为：配置（Key 掩码）、沙箱 ID、命令结果、文件读写、Python 版本、释放确认。

## 边界

- 极速版兼容 E2B SDK 的常用能力（生命周期、命令、文件、模板、按标签创建）。
- Volume、Template V3、标签 API、Metrics、Logs、SOCKS5 代理、BYOC 等不可用，需要时走阿里云原生接口或容器版。
- 沙箱按用量计费，脚本在 `finally` 中释放，异常时也会 kill。
