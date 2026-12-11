# 本地 Gitea 验证环境

用于验证考核/课程项目的 git 仓库持久化、分发与 PR 回流流程。仅绑定回环地址，局域网设备访问不到。

## 访问信息

| 项 | 值 |
| --- | --- |
| Web 地址 | http://127.0.0.1:3000/ |
| SSH 地址 | ssh://git@127.0.0.1:2222/ |
| 管理员账号 | `giteaadmin` |
| 管理员密码 | 首次启动时自行设置，勿用默认弱口令 |
| 管理员邮箱 | `admin@local.invalid` |

**提醒：**注册已关闭，学员账号由管理员在管理后台手动创建。初始密码仅供本地验证，勿用于其他环境。

## 配置与数据

1. 编排文件：`cloud/gitea/docker-compose.yml`。
2. 镜像：`docker.gitea.com/gitea:1.24`。
3. 数据卷：`gitea_gitea-data`，挂载到容器 `/data`，SQLite 数据库与仓库数据都在其中。
4. 服务端口仅绑定 `127.0.0.1`，网页 3000、SSH 2222。

## 常用命令

在 `cloud/gitea/` 目录下执行，命令需带 Docker 凭证助手路径：

```bash
export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"

# 启动 / 停止
docker compose up -d
docker compose down

# 状态与日志
docker compose ps
docker logs gitea-local

# 创建学员账号（管理员权限）
docker exec -u git gitea-local gitea admin user create \
  --username <用户名> --password <密码> --email <邮箱>
```

## 数据清理

停止并移除容器与数据卷会清空所有仓库与账号，操作不可逆：

```bash
docker compose down -v
```
