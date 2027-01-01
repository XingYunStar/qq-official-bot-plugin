# QQBot 插件市场

这个目录是 QQBot 插件市场的**官方数据源**，同时镜像到 GitHub 和 Gitee：

- GitHub：<https://github.com/XingYunStar/qq-official-bot-plugin>
- Gitee：<https://gitee.com/XingYunStar/qq-official-bot-plugin>
- WebUI：登录后进入「插件 → 插件市场」

## 目录结构

```text
market/
├── catalog.json          # 插件目录（市场索引）
├── schema.json           # catalog.json 的 JSON Schema
├── sources.json          # 市场镜像源列表（Gitee / GitHub / CDN / 加速站）
├── README.md             # 本文件
└── plugins/
    └── qqbot-group-admin.js
```

- `catalog.json` 是市场索引，WebUI 通过它搜索和安装插件。
- `plugins/*.js` 是单文件插件源码。
- `sources.json` 是 WebUI 拉取市场时使用的镜像列表。
- 市场插件安装后会写入 TRSS-Yunzai 的 `plugins/example/`。

## 上传插件：PR 流程

插件市场只接受 **Pull Request** 上传，不接受直接推送插件文件。

### 1. Fork 仓库

在 GitHub Fork `XingYunStar/qq-official-bot-plugin`，然后 clone 你的 Fork。

### 2. 添加插件文件

把单文件插件放到：

```text
market/plugins/<插件文件名>.js
```

要求：

- 只支持单文件 `.js` 插件，文件名安全、不能包含路径。
- 必须使用 `export class ... extends plugin`。
- `super({...})` 至少包含 `name` 和 `dsc`。
- 代码大小不超过 2MB。
- 不能包含私钥、GitHub Token 等敏感内容。
- 不能依赖市场自动安装 npm 依赖；需要第三方包时请确认 TRSS 环境已安装。

### 3. 更新 catalog.json

运行：

```bash
node scripts/build-market-catalog.mjs
```

它会扫描 `market/plugins/*.js`，生成/更新 `market/catalog.json`，并计算 `size` 和 `sha256`。

然后手动补充或修改：

- `tags`：至少 1 个标签，最多 12 个
- `description`：插件简介
- `homepage`：可选
- `version`：`1.0.0` 形式
- `author`

`catalog.json` 的插件条目格式见 `schema.json`。

### 4. 本地校验

```bash
node scripts/validate-market-pr.mjs
```

校验通过后再提交。

### 5. 提交 PR

```bash
git checkout -b market/my-plugin
git add market/plugins/my-plugin.js market/catalog.json
git commit -m "新增插件：my-plugin"
git push origin market/my-plugin
```

在 GitHub 打开 PR，目标分支选 `main`（或 `dev`）。

### 6. 自动校验与合并

GitHub Actions 工作流：

```text
.github/workflows/validate-plugin-market.yml
```

会在 PR 打开/更新时：

1. 读取 PR 变更（不会 checkout 或执行 PR 代码）
2. 运行 `scripts/validate-market-pr.mjs`
3. 校验通过：评论结果并开启自动合并（或直接合并）
4. 校验失败：评论错误，不合并

PR 必须满足：

- 只修改 `market/catalog.json` 和 `market/plugins/*.js`
- 至少新增/修改一个插件文件
- 插件文件必须登记在 `catalog.json`
- `size` / `sha256` 必须与文件一致
- 插件文件名、id、filename 不能重复
- 插件格式、语法、`super({ name, dsc })` 必须正确
- 不能删除/重命名市场文件
- 不能包含私钥/GitHub Token

> 仓库设置需要开启 **Allow auto-merge**；如果分支保护要求 review/status checks，请允许该工作流自动合并或调整保护规则。
>
> 工作流使用 `pull_request_target`，但只通过 API 读取 PR 文件并做静态校验，不执行 PR 中的任何代码。

## Gitee 镜像

Gitee 仓库是 GitHub 的镜像，供国内访问和安装：

```text
https://gitee.com/XingYunStar/qq-official-bot-plugin
```

- 插件 PR 请在 GitHub 提交；合并后由镜像工作流同步到 Gitee。
- 镜像工作流：`.github/workflows/mirror-to-gitee.yml`
- 需要在 GitHub 仓库 Secrets 中配置 `GITEE_TOKEN`（Gitee 私人令牌，具有仓库写入权限）。
- 如果未配置 `GITEE_TOKEN`，镜像工作流会跳过。

## WebUI 市场镜像

WebUI 会从 `sources.json` 列出的源拉取 `market/catalog.json`：

- Gitee 镜像
- GitHub Raw
- jsDelivr
- jsDelivr Gcore
- ghproxy.net
- gh-proxy.com

市场页面会显示每个源的连通状态；某个源超时或失败时会自动尝试其他源。插件安装时会从可用源下载插件文件，并校验 `sha256`。

## WebUI 提交 PR 助手

WebUI 的「插件市场 → 提交 PR」可以帮助：

- 校验插件格式
- 生成 `market/plugins/<文件名>.js` 下载文件
- 生成 `catalog.json` 条目片段
- 复制 PR 说明
- 打开 GitHub 新建文件/编辑 catalog 页面

WebUI 不会直接写 GitHub 仓库；最终上传仍然通过 PR。

## 安全

插件代码会在安装后被 TRSS-Yunzai 加载执行，拥有机器人能力。

- 只安装/发布你信任的代码。
- PR 校验只做格式和语法检查，不代表代码安全审计。
- 不要在插件中写 AppSecret、Token、Cookie、私钥。
- 发现恶意插件请提交 issue 或 PR 移除。

## 内置插件

当前内置插件：

- **QQBot 群管**：`market/plugins/qqbot-group-admin.js`
  - 禁言/解禁、撤回、入群申请、进群欢迎/退群欢送、违禁词
  - 中文乱序时长、简化审批、带声调拼音列表、配置自动重载
