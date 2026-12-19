# FlowPilot

[![CI](https://github.com/qbaiyuq1-arch/FlowPilot/actions/workflows/ci.yml/badge.svg)](https://github.com/qbaiyuq1-arch/FlowPilot/actions/workflows/ci.yml)

在本机浏览器中搭建和运行数据工作流。用条件端口分流，让独立任务并行执行，再按端口顺序合并结果。可以查看每一步的 JSON 输入、输出、耗时与错误，无需云账号或模型密钥。

## M4 · 模板与编辑器

打开「模板库」，选择「订单条件分流」，按 L 自动布局，按 Ctrl + Enter 运行。通过「运行历史」可将旧快照恢复为新草稿，不改变正在生效的自动任务。

[快速启动](#快速启动) · [模板导入导出、恢复、快捷键和预构建包](docs/m4.md) · [自动化和模型](docs/m3.md) · [节点和表达式](docs/m2.md)

![FlowPilot 模板库](docs/templates.png)

## M3 · 自动化与 AI

从「工作空间」创建「自动化通知」示例，手动运行后可以下载文件；在「自动化发布」选择定时或独立令牌的本机 Webhook。草稿与生效版互不影响。使用「AI 订单摘要」前需显式授权兼容模型地址。详见 [M3 配置、示例与验收](docs/m3.md)。

已有 M1/M2 用户请先停掉旧应用，备份数据库并保留 .env，执行 `Start-FlowPilot.cmd -Build`。手动部署需同步新依赖、重建前端并执行 `alembic upgrade head`。

## M2 · 从三个示例开始

打开「工作空间」并选择示例，每次创建独立副本。

| 示例 | 操作 | 对照结果 |
| --- | --- | --- |
| 订单条件分流 | 先运行，再将条件比较值从 100 改为 200 | 金额 128 从「大额订单」改走「常规订单」，未命中分支标为已跳过 |
| 并行汇总 | 可以先取消，再重新运行 | A 比 B 慢 1.8 秒，但结果仍为 `["慢分支", "快分支"]` |
| 订单商品筛选 | 对照过滤节点的输入与输出 | 数量至少 60 的手冲咖啡保留，拿铁被过滤 |

详见 [M2 节点、表达式与验收方法](docs/m2.md)。

## 试跑订单示例

1. 启动后访问 **http://127.0.0.1:8000**。首次打开空库会创建「订单数据提取」。
2. 点击右上角「运行工作流」。服务端发起真实 HTTP GET，从内置示例接口 `/demo/orders` 获取固定订单数据；`data.total` 的最终输出应为数字 **128**。
3. 将「JSON 提取」的路径改成 `data.items.0.name`，再运行应得到「手冲咖啡」。改成 `data.missing` 可验证错误定位。
4. 从「工作空间」新建空白工作流。在「添加节点」中点击或拖入节点，从右端口拖向下一节点的左端口。选中节点或连线后按 Delete 删除。修改会自动保存，运行前也会保存一次。

## 快速启动

依赖：Git、Node.js 22.12+（推荐 24）、pnpm 10.28.2、uv 和 Python 3.12。PostgreSQL 推荐 17。先克隆项目：

```sh
git clone https://github.com/qbaiyuq1-arch/FlowPilot.git
cd FlowPilot
```

### Windows x64：使用项目专用数据库

无现有 `.env` 或 `DATABASE_URL` 时，首次在 PowerShell 中执行：

```powershell
.\Start-FlowPilot.cmd -Portable
```

此选项通过 npm 下载固定版本的第三方 PostgreSQL Windows 二进制包，在 `.local/pgdata` 初始化独立实例（127.0.0.1:55438），将随机连接密码保存在根目录 `.env`，不注册系统服务。请保护这两个路径。后续直接双击 `Start-FlowPilot.cmd`，更新前端后加 `-Build`。如果本机策略不允许运行脚本，请用下方手动启动方式。

Ctrl+C 停止应用。数据库独立运行，停止该便携实例可在项目根目录执行：

```powershell
.\.local\node_modules\@embedded-postgres\windows-x64\native\bin\pg_ctl.exe -D .local/pgdata -m fast stop
```

### 已有 PostgreSQL / 跨平台

新建专用空数据库和有建表权限的角色。复制 `.env.example` 为 `.env` 并填写 `DATABASE_URL`。Windows 可直接运行启动脚本，不加 `-Portable`。或从根目录手动执行：

```sh
cd apps/web
pnpm install --frozen-lockfile
pnpm build
cd ../server
uv sync --locked --python 3.12
uv run alembic upgrade head
uv run uvicorn main:app --host 127.0.0.1 --port 8000 --no-access-log
```

页面和 API 由同一个进程提供。使用上文的 IP 地址而非 localhost，Host 和 Origin 会被校验。不要同时启动两个服务进程连接同一个库。

## 运行边界

- **有向无环图**：一个手动触发、至少一个输出，至多 24 个节点、48 条边。每个工作流最多同时执行 4 个节点。允许保存未接完的草稿，运行前校验。工作流按修订号写入，版本冲突不会覆盖另一个标签页的草稿。
- **仅供可信单用户本机使用**。本地访问可以取得会话，不提供操作系统用户之间的隔离；不要公开映射端口。仅处理非敏感数据，节点配置和结果会保存在数据库中，不要填写密钥。删除工作流会同步删除其历史。
- 默认只允许内置示例。需要其他公开 JSON API 时，在根目录 `.env` 中设置 `HTTP_ORIGINS=https://api.example.org,https://data.example.org` 并重启。仅填写可信的协议、主机和可选端口，不含路径。仅支持不带凭据、查询或片段的 GET；不跟随重定向；限未压缩 JSON、256 KiB、12 秒。来源许可不提供 DNS 或网络层隔离。
- 后台最多同时执行 3 条工作流，运行和排队合计最多 16 条。页面关闭不影响已提交任务。服务重启会将未完成记录标为已中断，不自动重放。界面展示最近 30 次运行，未配置自动清理。
- [架构与版本边界](docs/architecture.md)：M1 至 M4 的运行和编辑约定。

## 验证与贡献

从独立测试数据库启动应用，在第二个终端运行以下命令。测试会创建和删除测试工作流。未设置 `TEST_ORIGIN` 时，pytest 跳过需要服务或数据库的集成用例。

```sh
# Bash，PowerShell 使用 $env:TEST_ORIGIN='http://127.0.0.1:8000'
export TEST_ORIGIN=http://127.0.0.1:8000
cd apps/server
uv run ruff check
uv run ruff format --check
uv run alembic check
uv run pytest -q
cd ../web
pnpm exec prettier --check src tests '*.ts' '*.json' index.html
pnpm exec playwright install chromium
pnpm test:e2e
```

Windows 已安装 Edge 时，可跳过下载 Chromium，设置 `$env:PW_CHANNEL='msedge'`。前端与 API 改动请包含对应回归测试；数据库结构改动请同时提供 Alembic 迁移。
