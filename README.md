<div align="center">

# 🚀 qq-official-bot-plugin

**TRSS-Yunzai 的 QQ 官方机器人适配器插件**

基于 [qq-official-bot](https://www.npmjs.com/package/qq-official-bot) 重写，兼容旧版 [QQBot-Plugin](https://github.com/TimeRainStarSky/Yunzai-QQBot-Plugin)

[![TRSS-Yunzai](https://img.shields.io/badge/TRSS--Yunzai-3.1.3-8b5cf6?style=for-the-badge)](https://github.com/TimeRainStarSky/Yunzai)
[![QQBot](https://img.shields.io/badge/qq--official--bot-1.3.6-22d3ee?style=for-the-badge)](https://www.npmjs.com/package/qq-official-bot)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.12-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-10-f69220?style=for-the-badge&logo=pnpm&logoColor=white)](https://pnpm.io/)

[![QQ 群](https://img.shields.io/badge/QQ%20群-1046894467-12b7f5?style=for-the-badge&logo=tencentqq&logoColor=white)](https://qm.qq.com/q/WdZoPbyPsI)
[![机器人](https://img.shields.io/badge/机器人-流萤-ff69b4?style=for-the-badge&logo=qq&logoColor=white)](https://q.qq.com/qqbot/profile/?robot_uin=3889049339)
[![更新日志](https://img.shields.io/badge/更新日志-CHANGELOG-8b5cf6?style=for-the-badge&logo=readthedocs&logoColor=white)](CHANGELOG.md)

<br>

[快速开始](#快速开始) · [WebUI](#webui) · [插件市场](#插件市场) · [插件教程](docs/qqbot-plugin-tutorial.md) · [功能](#新版支持了什么) · [配置](#配置) · [更新日志](CHANGELOG.md) · [QQ 群](https://qm.qq.com/q/WdZoPbyPsI)

</div>

---

## 📚 目录

- [界面预览](#界面预览)
- [简介](#简介)
- [个人开发者机器人](#个人开发者机器人现在能做什么)
- [架构与消息流](#-架构与消息流)
- [最近更新](#-最近更新)
- [快速开始](#快速开始)
- [新版支持了什么](#新版支持了什么)
- [配置](#配置)
- [WebUI](#webui)
- [数据文件](#-数据文件)
- [指令沙箱](#-指令沙箱)
- [测试插件](#测试插件exampleqqbot-testjs)
- [插件市场](#插件市场)
- [与旧版的差异](#与旧版的差异)
- [已知限制](#已知限制)
- [测试](#测试)
- [致谢](#致谢)

---

## 界面预览

> 截图来自实际运行中的 TRSS-Yunzai 容器。

<p align="center">
  <img src="docs/screenshots/chat.png" alt="群聊界面" width="49%">
  <img src="docs/screenshots/config.png" alt="WebUI 配置页" width="49%">
</p>

<p align="center">
  群聊实时消息 · 可视化配置 · 截图数据已脱敏
</p>

---

## 简介

本插件是 [Yunzai-QQBot-Plugin](https://github.com/TimeRainStarSky/Yunzai-QQBot-Plugin)（基于 [`qq-group-bot`](https://www.npmjs.com/package/qq-group-bot)）的**新版实现**，改用持续维护的 [`qq-official-bot`](https://www.npmjs.com/package/qq-official-bot) 1.3.6，在保留旧版配置、命令、数据目录的基础上，补上了旧版缺失的一批官方能力。

- 适配器 ID、`config/QQBot.yaml`、`data/QQBot/`、`#QQBotxxx` 命令全部沿用旧版，**可以从旧版直接迁移**
- 收发消息内部仍使用 TRSS 熟悉的扁平消息结构，仅在适配器边界转换成 `qq-official-bot` 的 `{ type, data }`
- 赠送一个功能测试插件（[example/qqbot-test.js](example/qqbot-test.js)），首次启动时自动安装到 `plugins/example/`，方便验证各项能力
- WebUI 插件页面：本地插件、远程插件市场（GitHub / Gitee / 镜像）、PR 提交助手，以及完整的 [QQBot 插件开发教程](docs/qqbot-plugin-tutorial.md)

---

## 个人开发者机器人现在能做什么

QQ 开放平台个人开发者的机器人现在可以自由加入自己为群主 / 管理员的群聊：

- **不用 @ 也能回应**：群聊里点击机器人头像，进入设置，修改「获取群消息范围」
- **主动发送消息**：群聊里点击机器人头像，进入设置，启用「主动发言」
- **群管理**：撤回、禁言、踢人、监听进 / 退群、处理进群申请

> 需更新 QQ 为最新版；踢人需要同时在开放平台设置、设置群管理员、机器人管理员权限设置。
>
> 具体能力取决于 QQ 开放平台权限和群设置。

## 🧭 架构与消息流

### 组件关系

```mermaid
flowchart LR
  QQ[QQ 开放平台] <-->|WebSocket / WebHook| SDK[qq-official-bot]
  SDK <-->|事件 / 消息转换| AD[QQBot Adapter]
  AD <-->|扁平消息 / 事件总线| TRSS[TRSS-Yunzai]
  AD --> WEB[WebUI 控制台]
  WEB --> STATS[运营数据]
  WEB --> LOG[日志 / 报错]
  WEB --> CHAT[群聊 / 群管理]
  AD --> DATA[(data/QQBot)]
```

### 一条群消息

```mermaid
sequenceDiagram
  autonumber
  participant U as QQ 用户
  participant Q as QQ 开放平台
  participant S as qq-official-bot
  participant A as QQBot Adapter
  participant T as TRSS-Yunzai
  participant W as WebUI

  U->>Q: @机器人 发送消息
  Q-->>S: GROUP_AT_MESSAGE_CREATE
  S-->>A: 原始事件
  A->>A: 转换扁平消息 / 去重 / 补 reply
  A->>T: 派发 message 事件
  T-->>A: e.reply(...)
  A->>S: 发送群消息
  S->>Q: POST /v2/groups/.../messages
  A-->>W: 群聊 SSE / 日志 / 统计
```

---

## 🆕 最近更新

> 完整记录见 [CHANGELOG.md](CHANGELOG.md)。

| 日期 | 更新 |
| --- | --- |
| 2027-01-01 | 插件市场上架 GitHub / Gitee / jsDelivr / Gcore / ghproxy / gh-proxy；PR 自动校验与自动合并；WebUI 改为 PR 提交助手 |
| 2027-01-01 | WebUI 视觉刷新：分组侧栏、低饱和配色、统一卡片/表格/弹窗/登录页；插件市场卡片与镜像源状态 |
| 2027-01-01 | 新增 WebUI 插件页面与插件市场：本地插件、搜索/安装、完整开发教程 |
| 2027-01-01 | 插件市场内置独立插件 QQBot 群管（禁言/撤回/入群申请/欢迎/违禁词） |
| 2027-01-01 | QQBot 群管插件增强：中文乱序禁言、简化入群审批、违禁词带声调拼音、配置自动重载 |
| 2027-01-01 | 适配器支持 C2C 自动建议（`suggest_prompt`），测试插件新增 `#qqbot自动建议`，沙箱可显示建议 |
| 2026-11-23 | 视频/语音不再误走图片压缩；群文件临时链接改用 `/qqbotfile/` |
| 2026-11-23 | 被动回复重构：优先当前消息 ID，按权限切换主动消息，消息池按 60 分钟 / 5 分钟范围回退 |
| 2026-11-23 | 通知事件增加轻量 `toJSON`，避免序列化整个 SDK 客户端导致主线程卡死 |
| 2026-11-23 | 报错日志补充接口原始返回；测试插件新增 `#qqbot流式`、`#qqbot拉黑拒绝进群`、`#qqbot测试报错` |
| 2026-11-23 | WebUI 报错页补充用户/群/指令上下文；AppSecret 改为仅校验非空 |

---

## 快速开始

### 1. 准备

安装并启动 [TRSS-Yunzai](https://github.com/TimeRainStarSky/Yunzai)（Node.js **>= 20.12**）。

### 2. 安装插件

```bash
cd TRSS-Yunzai/plugins
git clone https://github.com/XingYunStar/qq-official-bot-plugin.git
# 国内网络可改用 Gitee 镜像：
# git clone https://gitee.com/XingYunStar/qq-official-bot-plugin.git
cd qq-official-bot-plugin
pnpm install
```
<details>
<summary>如果在pnpm install出现 报错</summary>

```
[WARN] The "pnpm" field in package.json is no longer read by pnpm. The following keys were ignored: "pnpm.onlyBuiltDependencies", "pnpm.patchedDependencies". See https://pnpm.io/settings for the new home of each setting.
[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: sharp@0.34.5

Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.
```
输入以下命令重新pnpm install即可解决
```bash
pnpm approve-builds sharp
pnpm install
```

</details>

**移除/停用旧的 [QQBot-Plugin](https://github.com/TimeRainStarSky/Yunzai-QQBot-Plugin)** 后重启 TRSS-Yunzai。两个插件都使用 `QQBot` 作为适配器 ID，不能同时启用；同时存在时本插件会自动跳过连接并报错。

### 3. 创建机器人

打开 [QQ 开放平台](https://q.qq.com/qqbot/dashboard/) 创建 Bot：

1. 创建机器人
2. 开发设置 → 得到 `AppID` 和 `AppSecret`（机器人 QQ 号可由接口自动获取）
3. 配置服务器 IP 白名单：填写服务器公网 IP；如果使用手机或本地电脑部署，填写对应手机或电脑的 IP

### 4. 配置账号

有两种方式，**任选一种即可**：

- 方式一：在 [WebUI](https://github.com/XingYunStar/qq-official-bot-plugin#webui) 里可视化配置
- 方式二：在 QQ 里发送 `#QQBot设置` 指令

#### 方式一：WebUI 可视化配置

在 [WebUI](https://github.com/XingYunStar/qq-official-bot-plugin#webui) 里完成机器人上线配置，不需要手动编写 YAML：

1. 打开 [WebUI](https://github.com/XingYunStar/qq-official-bot-plugin#webui) →「配置」
2. 选择 `config/QQBot.yaml` →「可视化配置」
3. 在「机器人账号」卡片点击「+ 添加机器人」
4. 填写：
   - AppID
   - AppSecret（非空即可）
   - 连接方式（WebSocket / WebHook）
   - 群聊、频道私域开关
5. 点击「保存并上线」，WebUI 会自动调用接口获取机器人 QQ 号、写入 YAML 并立即连接
6. 无需重启；只有 WebUI 端口、证书等进程级配置仍需要重启 TRSS

表单里只需要填 AppID + AppSecret，机器人 QQ 号会自动获取并显示；不直接显示最终 token 拼接字符串。AppSecret 支持「显示/隐藏」切换。保存后可以在「原始 YAML」里看到拼装出的 `token:` 行，方便核对或迁移。AppSecret 属于敏感信息，不要截图或分享配置。

#### 方式二：使用 `#QQBot设置` 指令

输入：

```text
#QQBot设置AppID:AppSecret
#QQBot设置AppID:AppSecret:2
```

- WebSocket 模式（推荐）

```
#QQBot设置102345678:aBcDeFgHiJkLmNoPqRsTuVwXyZ123432
```

- WebHook 模式（需要启用公网 HTTPS，在 `TRSS-Yunzai/config/config/server.yaml` 的 `https` 段配置证书 `key` / `cert`，并在[开放平台](https://q.qq.com/qqbot/dashboard/)添加回调地址 `url/QQBot` ，此模式有一定的延迟）

```
#QQBot设置102345678:aBcDeFgHiJkLmNoPqRsTuVwXyZ123432:2
```

发送后插件会自动调用开放平台接口获取机器人 QQ 号，再保存账号并连接。

兼容旧格式，仍然可用：

```text
#QQBot设置机器人QQ号:AppID:AppSecret:是否群Bot:是否频道私域
#QQBot设置机器人QQ号:AppID:AppSecret:2
#QQBot设置机器人QQ号:AppID:Token:AppSecret:是否群Bot:是否频道私域
```

> 已不再需要 Token。旧版 `机器人QQ号:AppID:Token:AppSecret:...` 的配置仍然兼容，Token 会被自动忽略。

<details>
<summary>群Bot / 频道私域是什么？</summary>

这两个字段对应 QQ 开放平台的 **intents（事件订阅位）**，决定平台把哪些事件推给机器人：

| 字段 | 值 | 对应 intent | 结果 |
| --- | --- | --- | --- |
| 群Bot | `1` | `GROUP_AND_C2C_EVENT`（1<<25） | 接收群 @消息、群全量消息（需开启「获取群消息范围」）、C2C 单聊、机器人被拉入/移出群；**不含成员增减、入群申请** |
| 群Bot | `1` | `GROUP_MEMBER`（1<<24） | 群成员进群/退群、入群申请；机器人需是群管理员，并在开放平台具备该 intent 权限 |
| 群Bot | `0` | 不订阅 | 收不到群/单聊事件，表现是「机器人在群里但 @ 没反应」 |
| 群Bot | `2` | WebHook | 不建立 WebSocket，事件由开放平台回调推送 |
| 频道私域 | `1` | `GUILD_MESSAGES`（1<<9） | **私域**频道机器人，接收频道内全部消息（`MESSAGE_CREATE`） |
| 频道私域 | `0` | `PUBLIC_GUILD_MESSAGES`（1<<30） | **公域**频道机器人，只接收 @机器人 / 回复机器人的消息（`AT_MESSAGE_CREATE`） |

> 注意：`GUILD_MESSAGES` 只有私域机器人能设置；公域机器人填 `1` 可能因无权限导致 WebSocket 鉴权报错。群机器人需要机器人本身具备群能力。`GROUP_MEMBER` 属于特殊 intent，平台未授权时会返回 `4014 intent无权限`；插件会记录错误并自动降级关闭该 intent，入群申请仍可由轮询兜底，授予权限后重启 TRSS 即可重试。

官方文档：

- [事件订阅与通知 · Intents](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/event-emit.html#%E4%BA%8B%E4%BB%B6%E8%AE%A2%E9%98%85intents)
- [频道消息事件](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/message/event.html)
- [群@机器人消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html)
- [群消息（全量模式）](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html)
- [单聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html)

</details>

### 5. 发送图片 / MD 消息
<details>
<summary>不想用 MD 消息，可切换普通消息</summary>


```
#QQBotMD机器人QQ号:legacy
```

> legacy（普通消息）模式下，频道/频道私信的本地图片会走 **multipart 上传**，不需要公网地址；群聊/单聊图片本来就走上行接口，也不需要。

<p align="center">
  <img src="docs/screenshots/markdown_legacy.png" alt="legacy 普通消息效果" width="58%">
</p>
</details>


<details>
<summary>使用 MD 按钮消息 / MD 消息</summary>

```
#QQBotMD机器人QQ号:raw
```
或
```
#QQBotMD机器人QQ号:inline
```

> raw / inline（MD 按钮消息 / MD 消息）模式下的图片会优先通过**官方素材管理**上传，Markdown 里直接使用 `qqbot-media://` 引用，**不再需要公网地址**；如果素材接口不可用（如没有权限），才会回退到公网 URL，这时才需要下面的配置：

<p align="center">
  <img src="docs/screenshots/markdown_raw.png" alt="raw Markdown 按钮消息效果" width="58%">
</p>


1. 在 `TRSS-Yunzai/config/config/server.yaml` 的 `url` 填入公网地址 **域名或 IP**（需放行 2536 端口，或反向代理到 TRSS 的内网地址），浏览器打开该地址，后台日志应出现访问请求。
2. 使用域名时，需要在宿主机把域名反向代理到 TRSS 的内网地址 `http://<TRSS内网IP>:2536`；docker 容器 TRSS 的内网 IP 可用下面命令查看（把 `TRSS` 换成你的容器名）：

   ```bash
   docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' TRSS
   ```

3. 如果图片加载失败，可以限制图片大小：`#QQBot图片限制2`（单位 MB，默认 3）。

> 说明：`url` 用于拼接图片等资源地址，必须是 QQ 能访问到的公网地址；只填 IP 时用 `http://IP:2536`。

`server.yaml` 示例（把域名/IP换成自己的）：

```yaml
# 服务器地址（素材上传失败时的回退地址；legacy 频道图片走 multipart 不需要）
url: http://bot.example.com
# 服务器端口
port: 2536
# 服务器缺省跳转地址
redirect: https://qm.qq.com/q/WdZoPbyPsI
# 服务器鉴权
auth: # Authorization: Bearer <access_token>

https:
  # url: https://localhost:2537
  # port: 2537
  # key: config/localhost.key
  # cert: config/localhost.crt
```
</details>

### 6. 基础命令

| 命令 | 说明 |
| --- | --- |
| `#QQBot账号` | 列出已配置账号 |
| `#QQBot设置AppID:AppSecret` | 添加/删除账号，自动获取机器人 QQ |
| `#QQBot设置AppID:AppSecret:2` | 使用 Webhook 模式，自动获取机器人 QQ |
| `#QQBot设置机器人QQ号:AppID:AppSecret:...` | 兼容旧格式（含 Token 也可） |
| `#QQBotMD机器人QQ号:raw/inline/legacy` | MD按钮消息 / MD消息 / 普通消息 |
| `#QQBot图片限制2` | 图片大小限制（MB，默认 3） |
| `#QQBot重连 [QQ号]` | 手动重连 |
| `#QQBot绑定用户QQ号` | 绑定按钮回调用户 |

## 新版支持了什么

| 能力 | 说明 |
| --- | --- |
| **群内全量消息** | 支持 `GROUP_MESSAGE_CREATE`（开启「获取群消息范围」后普通群消息也会派发）；按 `msg_id` 去重，只有真的 @机器人 才补自身 `at` |
| **群引用（收）** | QQ 群引用不在 `message_reference`，而在 `msg_elements`（`message_type=103`）+ `message_scene.ext`；插件会自动补 `reply` 元素、还原真实消息 ID，`e.getReply()` 可读取被引用内容 |
| **群引用（发）** | 按官方要求把 `message_reference.message_id` 转成 `msg_idx`（引用用户消息）或 `ref_idx`（引用机器人自己的消息），引用气泡正常显示；被动回复的 `msg_id` 由消息池决定 |
| **被动回复池** | 插件记录收到的群消息 ID，消息池保留 60 分钟；不限制单条消息的尝试次数。仅当平台返回明确的被动消息 ID 错误（304103 / 40034005 / 40034024 / 40034025 / 40034026 / 40034027 / 40034128）时改用下一条 ID；下一条仍失败才切换主动消息。超时、内容违规、主动消息频控等错误不盲目重发 |
| **MD 图片素材** | 通过官方素材管理上传图片（使用**发消息的那个机器人**上传，`qqbot-media://` 与机器人绑定），Markdown 中直接引用 `qqbot-media://`，不需要公网 URL；上传后 **1 分钟自动删除未复用的图**（复用次数=0）；按 Buffer MD5 复用（记录持久化），复用次数最高的 **20 张**不会被 1 分钟清理；每天清理复用次数=0 的记录、每周只保留复用次数最高的 20 张；素材达到 **100 张**或平台返回数量上限错误时清理最旧的 50 张素材、保留最近使用的图片再重试；同一机器人的素材上传与清理串行，避免并发清空导致图片引用失效；上传失败自动回退到 `server.yaml` 的 `url` |
| **群管理** | `e.group.muteMember()` 禁言、`e.group.kickMember()` 踢人、`e.group.getInfo()` 群信息、`e.group.getBotState()` 机器人状态、`e.group.getAnnounces()` 群公告、`e.group.getMemberInfo()` 成员信息；`e.member.is_admin / is_owner`；WebUI 群聊支持右键 @、引用、禁言、踢人、退出群聊 |
| **群通知** | 成员进群/退群 → `notice.group.increase/decrease`；入群申请 → `notice.group.join_request`（依赖 `GROUP_MEMBER` intent + 管理员权限）；机器人被拉群 → `notice.group.bot.increase`；机器人主动消息/接收范围/权限/成员角色变更 → `notice.group.bot_proactive_msg_change` / `bot_recv_scope_change` / `bot_permission_change` / `member_role_change` |
| **成员身份 / 昵称** | 优先使用消息事件 `author` / `mentions` 自带的 `member_role`、`username`，不依赖需要申请权限的「群成员详情」接口（接口报 `11253` 时自动回退） |
| **入群审批** | 通过 `qq-official-bot` 的入群申请接口查询、同意、拒绝 |
| **频道图片** | legacy（普通消息）模式支持 **multipart `file_image`** 直传，不依赖公网 URL；MD 模式优先素材上传，失败再转公网 URL |
| **URL 处理** | `toQRCode: true` 转二维码（旧行为）、`"link"` 转 Markdown 链接 `[host](url)`、`false` 原样发送 |
| **稳定性** | 断线退避重连、心跳超时探测、access_token 失败无限重试、重复连接清理、与旧插件冲突时自动跳过连接 |
| **Webhook** | 继续复用 TRSS 的 `/QQBot` 路由，签名改用 SDK 的 Ed25519（不再依赖 tweetnacl） |
| **日志中心** | 历史日志 + 实时日志；连续滚动窗口；全文件搜索可随时停止；命中结果跳转定位；ANSI 彩色日志；大文件按行索引分页，不把整份日志塞给浏览器 |
| **报错归档** | 按错误码查看最近 30 天报错；保存发送内容、调用参数、请求、响应、堆栈；默认屏蔽 `40034005` / `40034105` / `40034128`；WebUI 可直接查看完整上下文 |
| **数据管理** | 「数据」页：浏览 `data/QQBot`、查看 JSON/NDJSON、编辑保存、上传、下载、删除、新建目录；自动隐藏 `webui.json` 等认证文件，禁止路径穿越 |
| **指令沙箱** | 「沙箱」页：模拟群聊/私聊事件执行机器人指令，不连接 QQ；像聊天一样显示当前历史，流式追加回复；渲染 Markdown、KaTeX 公式、图片、语音/视频/文件、键盘按钮、`msg_type=8` 图文卡片、自动建议；捕获原始回复 JSON |
| **运营数据** | WebUI 运营数据页：昨天 / 近 7 / 14 / 30 天 / 本月 / 总览 / 自定义范围；QQ 不提供当天数据，因此不显示「今天」 |
| **Markdown / 图文卡片** | 支持 Markdown、表格、KaTeX 颜色公式、图片、内嵌键盘按钮和 `msg_type=8` 图文卡片；卡片可同时携带 keyboard |
| **自动建议** | C2C 单聊文本 / Markdown 消息支持 `suggest_prompt`；在消息中加入 `{ type: "suggest", data: ["建议1", "建议2"] }` 即可，最多 3 条（仅私聊，群聊自动忽略） |
| **WebUI** | 内置管理面板：配置、日志、报错、数据、素材、群成员、群聊、菜单、运营数据；群聊支持右键退出；配置只填 AppID+AppSecret 自动获取机器人 QQ；密码在日志和 `data/QQBot/webui.json` |
| **插件页面 / 插件市场** | 「插件」页：本地插件扫描、远程市场（GitHub/Gitee/镜像）、搜索、安装到 `plugins/example/`、PR 提交助手、完整 QQBot 插件开发教程；镜像源状态与缓存回退 |
| **测试插件自动安装** | 首次启动把 `example/qqbot-test.js` 复制到 `plugins/example/`，并向 master 发送使用说明（单聊） |

## 配置

沿用旧版的 `TRSS-Yunzai/config/QQBot.yaml`，不需要重新配置账号。

```yaml
# 推荐：只填 AppID:AppSecret，机器人QQ号由接口自动获取
# Webhook 模式：AppID:AppSecret:2
# 兼容：机器人QQ号:AppID:AppSecret:是否群Bot:是否频道私域
# 兼容旧版带 Token：机器人QQ号:AppID:Token:AppSecret:是否群Bot:是否频道私域
token:
  - 102000000:aBcDeFgHiJkLmNoPqRsTuVwXyZ123432

bot:
  sandbox: false        # 已废弃，新平台统一域名，保留仅为兼容
  maxRetry: .inf
  timeout: 30000

toQRCode: link          # true=二维码 / link=Markdown 链接 / false=原样
toCallback: true
toBotUpload: true
hideGuildRecall: false
imageLength: 3
autoInstallExample: true  # 首次启动把测试插件装到 plugins/example/

idFormat:                 # 用于生成 e.user_id 与 e.group_id
  prefix: none            # none=裸 openid（Windows 安全，默认）/ qq=机器人QQ / appid=机器人AppID
  separator: ":"          # 前缀分隔符，可填 :、_ 或任意自定义字符；prefix=none 时不生效

fileFallback:
  notify: true            # 群文件超过上限时发送提示，1 分钟后自动撤回
  log: true               # 是否记录群文件超限日志

webui:
  enabled: true
  port: 2580
  host: 0.0.0.0

markdown:
  "114514": raw         # raw=Markdown按钮消息 / inline=Markdown消息 / legacy=普通消息 / 模板ID
```

| 配置项 | 说明 |
| --- | --- |
| `token` | 账号列表：推荐 `AppID:AppSecret`（自动获取机器人QQ）；兼容 `机器人QQ号:AppID:AppSecret:...` 和旧版含 Token 格式 |
| 自动获取QQ | 只填 AppID+AppSecret 时，启动/保存/添加账号会请求开放平台获取机器人 QQ；接口失败会记录错误，此时可改用显式 QQ 格式 |
| `bot` | 传给 SDK 的公共配置；`sandbox` 已废弃，`maxRetry` / `timeout` 仍生效 |
| `toQRCode` | URL 处理方式：`true` 二维码、`"link"` Markdown 链接、`false` 原样 |
| `markdown` | 消息发送方式：`raw`（Markdown 按钮消息）/ `inline`（Markdown 消息）/ `legacy`（普通消息，不用 Markdown）/ 模板 ID |
| `groupMemberEvent` | 是否订阅 `GROUP_MEMBER`（1<<24）以接收成员增减、入群申请，默认 `true`；平台返回 4014 时运行期自动降级 |
| `autoInstallExample` | 是否在首次启动时自动安装测试插件（默认 `true`） |
| `toBotUpload` | 图片发送方式：`true` 优先上传官方素材（`qqbot-media://`，失败回退公网 URL）；`false` 直接使用公网 URL。WebUI 配置中心为「图片发送方式」下拉框，保存后立即生效 |
| `idFormat` | 用户/群 ID 格式：`prefix` 为 `none`（默认，裸 openid，Windows 文件名安全）、`qq`（机器人QQ）或 `appid`（机器人 AppID）；`separator` 可自定义（如 `:`、`_`）。WebUI 配置中心可修改，保存后新事件立即生效 |
| `fileFallback` | 群文件超过平台上限时，按 `config/config/server.yaml` 的 `url` 生成 `/qqbotfile/` 临时下载链接；`notify` 控制「群文件超过上限」提示，`log` 控制日志。单文件 ≤1MB 保留 1 小时，≤10MB 保留 10 分钟，>10MB 不保存 |
| `exampleGuideSent` | 是否已向 master 发送过测试插件说明（发送成功后自动置 `true`） |
| `webui` | WebUI 配置：`enabled` / `port`（默认 2580）/ `host`（默认 0.0.0.0） |
| `reconnect` | 重连/心跳参数，同旧版 |
| 其余 | `toCallback` / `hideGuildRecall` / `imageLength` / `permission` 同旧版 |

### 数据文件

- `data/QQBot/<机器人QQ号>/materials.json`：素材复用记录（MD5、复用次数、image_id）
  - 上传/复用后延迟写盘，重启后仍可复用
  - **每次连接机器人**都会读取 `lastDaily` / `lastWeekly` 时间戳，判断是否达到清理时间；到期立即清理并写回时间戳（TRSS 每天只运行 1 分钟也能触发）
  - 首次上传复用次数 = 0，每次 MD5 复用 +1
  - **1 分钟**后清理复用次数 = 0 的素材；复用过的保留
  - **每天**清理复用次数 = 0 的记录；**每周**只保留复用次数最高的 20 张
- `data/QQBot/error-log.ndjson`：QQBot 报错归档（30 天）
  - `error-log.json`：屏蔽错误码和保留天数配置
- `data/QQBot/<机器人QQ号>/refmap.ndjson`：`REFIDX` → 真实消息 ID 的引用索引
  - 收到的消息保留 **24 小时**，机器人自己发的消息保留 **7 天**
  - 每次启动时清理过期记录并原子重写；运行中每 10 分钟清理内存，按需压缩文件
  - 这样即使 TRSS 每天只运行 1 分钟，也能在启动时完成清理

## WebUI

插件启动时会在 `2580` 端口启动 WebUI（可在 `config/QQBot.yaml` 的 `webui` 中修改）：

<p align="center">
  <img src="docs/screenshots/logs.png" alt="运行日志" width="49%">
  <img src="docs/screenshots/errors.png" alt="报错归档" width="49%">
</p>

<p align="center">
  日志中心与报错归档
</p>

- 地址：`http://127.0.0.1:2580`
- 首次启动自动生成初始密码，打印在 TRSS 日志，也可在登录页点「打印密码到日志」（30 秒冷却）
- **首次登录成功后必须设置自己的密码**；设置完成后不再打印初始密码
- 功能：
  - 前端：`webui/index.html` + `webui/style.css` + `webui/app.js`（结构/样式/逻辑分离，改前端刷新即可，不用重启）
  - 配置：`config/QQBot.yaml` 使用可视化表单（基础/WebUI/机器人/重连/Markdown/机器人账号），带字段校验并保留原有 YAML 结构；机器人 Token 按账号拆分成分字段表单，保存时才拼装成 YAML 行；「保存并上线」会立即连接新增/修改的机器人账号并断开已删除账号；其它 `config/*.yaml` 与 `config/config/*.yaml` 使用原始 YAML 编辑器
  - 日志：默认进入日志页即开始实时；hook 全局 `logger`（含 `Bot.makeLog`）捕获所有插件日志；支持 ANSI 彩色显示、连续滚动自动加载、全文件搜索、随时停止搜索；自动把群 openid / 成员 openid 替换成短 ID + 群名/成员名
  - 报错：按错误码归档，默认屏蔽 40034005 / 40034105 / 40034128；每条保留发送内容、调用参数、请求、响应和完整堆栈；保留 30 天
  - 数据：浏览 `data/QQBot` 文件树，预览/编辑 JSON 和 NDJSON，上传、下载、删除、新建目录；`webui.json` 等认证文件不会显示或返回内容
  - 沙箱：模拟群聊/私聊消息执行任意机器人指令，聊天式显示当前历史，流式追加回复；渲染 Markdown、公式、按钮、图文卡片、富媒体和自动建议，不发送到真实 QQ
  - 系统状态：负载（1/5/15）、CPU、GPU（nvidia-smi）、内存、SWAP、磁盘、网络速率/网卡、Node 内存、运行时间、机器人数，3 秒自动刷新
  - 素材：查看/删除 Markdown 素材（`qqbot-media://`）
  - 群管理：群头像/群名/成员数、总指令数/今日指令、群内能力（管理员、主动消息、全量消息）、成员列表、禁言/解除/踢人、群黑名单
  - 群聊：仿 QQ 三栏界面，群列表/成员列表每 15 秒自动刷新（页面隐藏时暂停，没有刷新按钮），消息走 SSE 实时；右键群聊可打开或退出群聊；聊天图片服务端缩略到 1200px 并缓存，避免超大截图解码卡顿；群头像用 QQ 开放平台 / OneBot 群列表按群名匹配并缓存到 `data/QQBot/group-avatar-cache.json`，5 分钟尝试刷新，旧缓存不丢弃；成员昵称/头像/身份落盘 `data/QQBot/member-cache.json` 永久保存（缓存 5 分钟只用于控制读取频率，不删除旧成员）；右键成员可 @、按自定义时长禁言、解除、踢出，右键消息可复制文字/图片/链接、引用回复、撤回；@ 会去掉“机器人appid:”前缀；发送失败的消息显示红色感叹号，可点击重试；支持搜索群名、发送文本、Markdown/LaTeX（含 QQ `[#32px #32px](url)` 图片尺寸语法）、粘贴图片、选择本地图片；Markdown 附件占位符会剥离，图片/文件按卡片展示；引用消息里的 @openid 自动显示昵称（包括机器人昵称）；输入框可拖高；记录最多保留 24 小时并落盘
  - 本地群统计：按群记录消息量、指令使用量、每日趋势，保存在 `data/QQBot/group-stats.json`
  - 菜单/指令面板：可视化配置 C2C 自定义菜单（发送消息 / 链接 / 开关 / 折叠子菜单），以及 group / c2c / channel / dm 指令面板的创建、编辑、删除和指定用户/群管理
  - 运营数据：昨天 / 近 7 天 / 近 14 天 / 近 30 天 / 本月 / 总览 / 自定义范围（QQ 不提供当天数据，默认不显示「今天」）
  - 本地历史：WebUI 启动、登录和每 6 小时自动拉取官方 30 天数据并落盘 `data/QQBot/stats-history.json`，范围可以逐步超过 30 天；历史从启用本地采集后开始积累，官方不提供更早的回溯
  - 完整指标：活跃/消息/好友/群/频道、新增/回流、回复数/回复率/首回率、响应时间/轮次、用户画像（年龄/性别/地区）、群分布（分类/规模）、趋势图、全字段表格、JSON 导出
  - 前端增强：趋势图、命令面板（Ctrl+K）、日志搜索/暂停/下载、自动刷新、深色/浅色主题、移动端侧边栏

### 群聊右键菜单

<p align="center">
  <img src="docs/screenshots/chat-rightclick.png" alt="群聊右键：@、引用、禁言、踢人、退出群聊" width="92%">
</p>

在一个机器人拥有管理员权限的群里：

- 右键群列表：打开群聊 / **退出群聊**
- 右键成员：**@ 成员** / **禁言** / 解除禁言 / **踢出群**
- 右键消息：复制 / **引用回复** / 撤回

图中鼠标指针为演示叠加，实际菜单会出现在右键位置。

### 运营数据（近 30 天）

<p align="center">
  <img src="docs/screenshots/stats-30d.png" alt="近 30 天运营数据" width="82%">
</p>

展示活跃用户、消息量、回复率、好友/群库存、详细指标和用户画像；支持近 7 / 14 / 30 天、本月、总览和自定义范围。

> QQ 开放平台不提供当天数据，所以 WebUI 不显示「今天」。

### Docker 反向代理

WebUI 监听容器内 `0.0.0.0:2580`，需要把宿主机端口反向代理到容器内 IP：

```bash
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' TRSS
```

Nginx 示例：

```nginx
location /qqbot-webui/ {
    proxy_pass http://<容器IP>:2580/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    # 实时日志使用 SSE，关闭缓冲
    proxy_buffering off;
}
```

也可以直接把宿主机 `2580` 端口映射到TRSS容器 `2580`。

### QQ 开放平台登录

运营数据来自 `q.qq.com/qqbot/dashboard/` 后台接口，需要 QQ 开放平台登录态。WebUI 支持两种方式：

**扫码登录（推荐）**

1. WebUI →「QQ 登录」→「扫码登录」
2. 手机 QQ 扫码并确认
3. 登录成功后 Cookie 自动保存，WebUI 会列出该 QQ 名下的机器人
4. 点击要查看的机器人，回到「运营数据」即可查看（支持未连接到 TRSS 的机器人）

**粘贴 Cookie**

1. 浏览器登录 [https://q.qq.com/qqbot/dashboard/](https://q.qq.com/qqbot/dashboard/)，打开开发者后台
2. F12 → Network，复制任意请求的 `Cookie` 请求头
3. WebUI →「QQ 登录」→ 粘贴 Cookie → 保存

> 官方数据接口只提供最近 7/14/30 天；本月、总览、自定义范围基于 30 天数据计算。

## 📁 数据文件

「数据」页用于管理：

```text
data/QQBot/
```

<p align="center">
  <img src="docs/screenshots/data.png" alt="数据文件管理" width="82%">
</p>

支持：

- 目录浏览、上级目录
- JSON / NDJSON / JSONL 文本预览
- JSON 自动格式化
- 在线编辑并保存
- 下载文件
- 上传文本文件（最大 5MB）
- 删除文件或目录
- 新建目录
- 顶部显示整个 `data/QQBot` 的总占用、文件数和目录数
- 超过 2MB 的文件只预览前 2MB，可下载查看

安全限制：

- `webui.json` 等包含 WebUI 密码 / QQ Cookie 的文件不会出现在列表里
- 所有路径限制在 `data/QQBot` 内
- 拒绝 `..` 路径穿越和符号链接
- 需要 WebUI 登录后才能访问

> 管理数据文件属于高风险操作，删除前请先下载备份。

---

## 🧪 指令沙箱

「沙箱」页：

<p align="center">
  <img src="docs/screenshots/sandbox.png" alt="指令沙箱：聊天式对话、当前历史、任意指令" width="82%">
</p>

- 模拟群聊 / 私聊事件，直接输入任意机器人指令
- 可选择 master 权限
- 不连接 QQ，不会把消息发送到真实群或好友
- 像聊天页一样显示「你一句、机器人一句」和当前页面历史
- 回复通过流式接口实时追加，不再固定等待
- 捕获插件回复并渲染：
  - Markdown
  - KaTeX 行内 / 块级公式
  - 图片、语音、视频、文件
  - 键盘按钮（点击会重新执行相同指令）
  - 官方 `msg_type=8` 图文卡片
  - 原始回复 JSON

示例指令：

```text
#qqbot测试
#qqbot图文1
#qqbot图文2
#qqbot图文3
#qqbot卡片1
#qqbot卡片2
#qqbot卡片3
#qqbot公式
#qqbot媒体
```

> 沙箱只使用内存中的假 Bot；这能避免真实发送，但插件自身的网络/文件操作仍然可能发生。测试未知指令时请谨慎。

---

## 测试插件（example/qqbot-test.js）

<p align="center">
  <img src="docs/screenshots/card.png" alt="QQ 官方图文卡片效果" width="46%">
  <img src="docs/screenshots/markdown.png" alt="彩色公式与键盘按钮" width="46%">
</p>

<p align="center">
  <code>#qqbot卡片1</code> 与 <code>#qqbot公式</code> 在 QQ 客户端的实际效果
</p>

**不会随适配器一起加载**；复制到 `plugins/example/` 后由 TRSS 作为独立插件加载。安装插件后首次启动会自动复制到 `TRSS-Yunzai/plugins/example/qqbot-test.js`（如果该文件已存在则不会覆盖，更新测试插件请手动替换）。也可以在仓库里手动下载该文件放到 `plugins/example/`。

> 测试插件的进群、退群、机器人被拉群事件只写日志，不会自动向群里发送欢迎消息，避免大群被刷屏；需要发消息的测试请使用手动命令。

加载后发送 `#qqbot测试` 查看全部命令：

| 命令 | 测试内容 |
| --- | --- |
| `#qqbot昵称 [@某人]` | 获取昵称（消息事件字段优先） |
| `#qqbot群名` | 获取群名（事件/缓存优先，其次群信息接口） |
| `#qqbot身份 [@某人]` | 群身份（群主/管理员/成员）、是否机器人、入群时间 |
| `#qqbotat` | `e.at` / `e.atBot` / at 元素解析结果 |
| `#qqbot引用` | 发送一条引用回复 |
| `#qqbot引用消息` | 读取被引用消息内容（支持 `msg_elements` 引用） |
| `#qqbot撤回` | 撤回测试消息；引用消息时撤回被引用那条 |
| `#qqbot连发` | 连续发送 10 条消息（测试被动回复消息池） |
| `#qqbot流式` / `#qqbot流式输出` | 私聊流式输出测试（Markdown 分片，仅私聊） |
| `#qqbot自动建议` | 私聊发送带自动建议（`suggest_prompt`）的消息（仅私聊） |
| `#qqbot群公告` | 查询群公告与入群须知 |
| `#qqbot拉黑拒绝进群 [序号]` | 拒绝入群申请并加入群黑名单 |
| `#qqbot测试报错` | 写入带用户/群/指令上下文的测试报错 |
| `#qqbot大图` | 发送一张测试大图（URL，不压缩，素材上传/大图测试；兼容 `#qqbot9MB`） |
| `#qqbot图文` | ARK 图文卡片 + 内嵌键盘按钮（群聊/单聊） |
| `#qqbot图文1` | Markdown 图文卡片：图片 + 正文 + 单按钮 |
| `#qqbot图文2` | Markdown 图文卡片：双图 + 信息表格 |
| `#qqbot图文3` | Markdown 图文卡片：图片 + 多行按钮操作 |
| `#qqbot卡片1/2/3` | 官方 `msg_type=8` 图文卡片（tuwen），标题/描述/链接/图片 |
| `#qqbot公式` | 彩色 KaTeX 公式、渐变文字、表格和键盘按钮测试 |
| `#qqbot媒体` | 图片、语音、视频、群文件和 QQ 风格按钮测试 |
| `#qqbotwebui` | 查看 WebUI 地址和密码位置 |
| `#qqbot登录` | 查看 QQ 开放平台登录方式（WebUI 导入 Cookie） |
| `#qqbot数据 [today/yesterday/7d/14d/30d]` | 查看运营数据 |
| `#qqbot禁言 @某人 [秒数]` | 禁言，`0` 为解除（需要机器人是群管理员） |
| `#qqbot踢人 @某人 [拉黑]` | 踢人，可选加入群黑名单 |
| `#qqbot进群申请` | 待审批入群申请列表 |
| `#qqbot同意进群 [序号]` / `#qqbot拒绝进群 [序号]` | 审批入群申请 |
| `#qqbot原始` | 调试：输出本条消息的原始事件字段（`auth_token` 打码） |

权限：群管理命令要求发送者是 TRSS master 或群主/管理员；测试插件顶部有 `SKIP_PERMISSION_CHECK` 开关（默认 `false`）。

`#qqbot大图` 使用安全的公网测试图片，并标记 `noCompress`，**不经过图片压缩**。旧命令 `#qqbot9MB` 仍兼容。

### user_id 格式与 master 配置

QQ 官方机器人拿不到真实 QQ 号，事件里给的是 **user_openid**（32 位十六进制字符串），而且是按机器人隔离的。

默认 `idFormat.prefix: none`，因此 `e.user_id`、`e.sender.user_id`、`e.group_id` 现在是**裸 openid**，例如 `A12B3C4D00112233`，可以直接作为 Windows 文件名，不再出现冒号。以前的 `机器人AppID:openid` 只是旧版本遗留格式，仍可被解析，但新 ID 不再这样生成。

需要在 ID 中保留机器人信息时，可在 `config/QQBot.yaml` 或 WebUI「配置中心」选择：

```yaml
idFormat:
  prefix: qq       # qq=机器人QQ，appid=机器人AppID；none=裸 openid
  separator: ":"   # 可改为 "_" 或自定义字符
```

例如：

```text
机器人QQ + :    3890000000:A12B3C4D00112233
机器人QQ + _    3890000000_A12B3C4D00112233
AppID + :       1021000000:A12B3C4D00112233
AppID + _       1021000000_A12B3C4D00112233
无前缀          A12B3C4D00112233
```

自定义分隔符同样支持；`prefix: none` 时分隔符不生效。

> 旧版 Windows 曾用私用区字符 U+F03A 作分隔符，日志里不可见、配置容易对不上。现在默认使用裸 openid；配置前缀时可以使用 `:`、`_` 或自定义分隔符。代码读取旧缓存/旧配置时仍兼容 `:`、`_`、U+F03A。

`config/config/other.yaml` 的 master 写法要和当前 `idFormat` 对应的 `e.user_id` 一致；默认无前缀时直接写裸 openid：

```yaml
# 默认 idFormat.prefix: none，直接写裸 openid
masterQQ:
  - "ABCDEF0123456789ABCDEF0123456789"

# Bot账号:主人帐号；无前缀时值也是裸 openid
master:
  - "3889049339:ABCDEF0123456789ABCDEF0123456789"
```

不知道自己的 ID 就给机器人发一条消息，看日志里的 `好友消息：[<当前格式的user_id>]`，或发 `#qqbot原始` 查看事件字段；也可以先在群里用 `#QQBot绑定用户` 绑定。默认无前缀时 master 直接填写裸 openid；使用前缀时填写完整的 `e.user_id`。

> 如果你选择了 `idFormat.prefix: qq` 或 `appid`，master 请填写与当前格式一致的完整 ID；使用默认 `none` 时填写裸 openid 即可。旧版 `:`、`_`、U+F03A 数据仍可读取。

### master 单聊通知

首次自动安装（或首次启动且尚未发送过）时，插件会向 **master** 发送一条单聊使用说明，发送成功后写入 `exampleGuideSent`，之后不会重复打扰。master 来自 `config/config/other.yaml`（按机器人 ID 分组），写法见上一节。

找不到可用 master 时只会输出一条 warn 日志，不影响使用。

## 插件市场

WebUI 新增「插件」页面，包含「本地插件」「插件市场」「开发教程」三个子页：

- **本地插件**：扫描 `plugins/` 与 `plugins/example/*.js`，显示名称、描述、类型、版本/作者、路径、大小/更新时间；单文件插件可「提交 PR」。
- **插件市场**：从 GitHub / Gitee / 镜像源拉取 `market/catalog.json`，支持搜索、安装到 `plugins/example/`、显示镜像源连通状态与延迟；安装时校验 `sha256`。
- **提交 PR**：校验单文件插件格式，生成 `market/plugins/<文件名>.js` 和 `catalog.json` 条目，提供下载/复制和 GitHub 链接；不会直接写仓库。
- **开发教程**：完整教程见 [docs/qqbot-plugin-tutorial.md](docs/qqbot-plugin-tutorial.md)，覆盖 TRSS-Yunzai 插件基础、QQ 官方机器人适配器、Markdown/按钮、群管 API、入群申请、事件监听、PR 发布流程。

### 远程市场与 PR

插件市场数据在仓库的 [`market/`](market/) 目录，同时托管在：

- GitHub：<https://github.com/XingYunStar/qq-official-bot-plugin>
- Gitee：<https://gitee.com/XingYunStar/qq-official-bot-plugin>

市场目录：

```text
market/
├── catalog.json          # 插件索引
├── schema.json           # catalog.json 的 JSON Schema
├── sources.json          # WebUI 镜像源列表
├── README.md             # PR 提交说明
└── plugins/
    └── qqbot-group-admin.js
```

镜像源（见 [`market/sources.json`](market/sources.json)）：

| 源 | 地址 |
| --- | --- |
| Gitee 镜像 | `https://gitee.com/XingYunStar/qq-official-bot-plugin/raw/main/` |
| GitHub Raw | `https://raw.githubusercontent.com/XingYunStar/qq-official-bot-plugin/main/` |
| jsDelivr | `https://cdn.jsdelivr.net/gh/XingYunStar/qq-official-bot-plugin@main/` |
| jsDelivr Gcore | `https://gcore.jsdelivr.net/gh/XingYunStar/qq-official-bot-plugin@main/` |
| ghproxy.net | `https://ghproxy.net/https://raw.githubusercontent.com/XingYunStar/qq-official-bot-plugin/main/` |
| gh-proxy.com | `https://gh-proxy.com/https://raw.githubusercontent.com/XingYunStar/qq-official-bot-plugin/main/` |

WebUI 会并行探测这些源，显示 `N/N 可用`、延迟和失败状态；某个源失败时自动使用其他源或缓存。

上传插件只接受 **PR**：

1. Fork 仓库，在 `market/plugins/` 添加单文件 `.js`。
2. 运行 `node scripts/build-market-catalog.mjs` 更新 `market/catalog.json`。
3. 运行 `node scripts/validate-market-pr.mjs` 本地校验。
4. 提交 PR 到 `main`（或 `dev`）。
5. GitHub Action [validate-plugin-market.yml](.github/workflows/validate-plugin-market.yml) 校验格式；合规 PR 自动合并（Squash）。
6. Gitee 作为镜像，由 [mirror-to-gitee.yml](.github/workflows/mirror-to-gitee.yml) 在合并后同步；需要配置 `GITEE_TOKEN` secret。

PR 只允许修改 `market/catalog.json` 和 `market/plugins/*.js`；插件必须登记、`size`/`sha256` 必须匹配、不能包含私钥/GitHub Token。工作流只读取 PR 文件并做静态校验，不执行 PR 代码。

> 市场目前只支持单文件 `.js` 插件；目录插件只展示，不能通过 PR 提交。
>
> 单文件插件不会自动安装 npm 依赖；需要第三方包时，请确认 TRSS 环境已安装，或在目录插件中声明依赖。
>
> WebUI 的「提交 PR」只生成文件，不会绕过 PR 直接写仓库。`data/QQBot/plugin-market/` 仅作为缓存、离线回退和内置插件种子。

![插件市场](docs/screenshots/plugin-market.png)

### 内置插件：QQBot 群管

「QQBot 群管」是独立插件，不是适配器内置功能；由插件市场分发。安装方式：

1. 登录 WebUI → 插件 → 插件市场。
2. 搜索「群管」。
3. 点击「安装」，文件会写入 `plugins/example/qqbot-group-admin.js`。

> 也可以手动复制 `market/plugins/qqbot-group-admin.js` 到 `plugins/example/`。
>
> 插件源码：`market/plugins/qqbot-group-admin.js`；安装后：`plugins/example/qqbot-group-admin.js`。
>
> 只对 `adapter_id === "QQBot"` 生效；需要机器人是群管理员。违禁词还需要群主开启「获取群内全部消息」。插件使用 Markdown 和按钮，建议适配器保持默认的 Markdown 模式。入群申请通知依赖 `GROUP_MEMBER` intent（适配器默认开启）。

#### 功能

- 禁言 / 解禁：支持 `@成员` 或 openid，也支持 `@成员 禁言`、`禁言@成员`、`@成员 解禁`、`解禁@成员`（兼容「解决」）；时长支持乱序、中文数字和混合写法，如 `2小时五天8秒十二分钟`、`两小时三十二分零八秒一二天`，也支持 `1天2小时3分钟4秒`、`1d2h3m4s`、纯数字秒，`0` 表示解禁，最多 30 天
- 撤回：引用消息后发送 `/撤回`，或 `/撤回 <消息ID>`
- 新人进群 / 退群：进群欢迎、退群欢送，可开关、可自定义模板（`{member}` `{nickname}` `{group}` `{bot}`）
- 入群申请：通知、按钮审批、管理员/所有人处理权限、自动同意、关键词自动同意、关键词未命中自动拒绝；`/处理入群申请` 只需 openid，自动查找该用户最新申请 ID
- 违禁词：关键词 / 正则、撤回、禁言、列表、增删改、清空；普通成员触发，管理员 / 群主 / 机器人豁免；列表显示带声调拼音（`pinyin-pro`，非中文词条隐藏）
- 群管状态：查看机器人身份、主动消息、接收消息范围
- 群管重载：手动清空本群配置、昵称、状态缓存；配置/昵称文件变更会自动监听重载，状态异常时可手动强制刷新

> 中文数字支持标准写法（`十二`、`三十二`）和逐位写法（`一二`=12、`零八`=8），`两`=2；乱序单位会按秒累加。

#### 命令

| 命令 | 说明 |
| --- | --- |
| `/群管帮助` / `/群管状态` / `/群管重载` | 帮助、状态检查、手动强制刷新缓存（配置变更通常自动重载） |
| `/禁言 @成员 <时长>` / `/禁言 <openid> <时长>` | 禁言；也支持 `@成员 禁言 <时长>`、`禁言@成员 <时长>`；`0` 表示解禁 |
| `/解禁 @成员` / `/解禁 <openid>` | 解除禁言；也支持 `@成员 解禁`、`解禁@成员`，兼容「解决」 |
| `/撤回` | 引用一条消息后撤回；也可 `/撤回 <消息ID>` |
| `/新人进群帮助` | 入群申请、关键词、欢迎/欢送设置说明 |
| `/入群申请列表` | 仅群管理员可执行；查看待审批的入群申请 |
| `/开启入群申请通知` / `/关闭入群申请通知` | 入群申请通知开关 |
| `/开启入群申请处理权限` / `/关闭入群申请处理权限` | 仅管理员 / 所有人可处理入群申请 |
| `/开启入群申请自动同意` / `/关闭入群申请自动同意` | 自动同意入群申请 |
| `/设置入群申请关键词自动同意 <关键词>` | 添加关键词自动同意（可多次添加） |
| `/清空入群申请关键词自动同意` | 清空关键词 |
| `/开启入群申请关键词未命中自动拒绝` / `/关闭入群申请关键词未命中自动拒绝` | 未命中关键词时自动拒绝 |
| `/开启进群欢迎` / `/关闭进群欢迎` | 进群欢迎开关 |
| `/设置进群欢迎 <内容>` / `/查看进群欢迎` | 设置 / 查看进群欢迎模板 |
| `/开启退群欢送` / `/关闭退群欢送` | 退群欢送开关 |
| `/设置退群欢送 <内容>` / `/查看退群欢送` | 设置 / 查看退群欢送模板 |
| `/违禁词帮助` | 违禁词说明与状态 |
| `/开启违禁词` / `/关闭违禁词` | 违禁词功能开关 |
| `/添加违禁词 <词>` | 添加违禁词（默认仅撤回） |
| `/设置禁言 <词> <时长>` | 设置违禁词触发后的禁言时长（`0` 关闭） |
| `/设置撤回 <词> 开启或关闭` | 设置违禁词触发后是否撤回 |
| `/违禁词列表` | 仅群管理员可执行；显示带声调拼音，非中文词条隐藏 |
| `/删除违禁词 <词>` / `/ID删除违禁词 <序号>` / `/清空违禁词` | 删除 / 清空违禁词 |
| `/处理入群申请 <openid> <同意 / 拒绝 / 拉黑拒绝> [理由]` | 处理入群申请（自动查找该用户最新申请 ID；旧写法 `<openid> <申请ID> <操作> [理由]` 仍兼容） |

#### 数据文件

```text
data/QQBot/group-admin/<机器人QQ号>/<群openid>/config.json    # 本群配置
data/QQBot/group-admin/<机器人QQ号>/<群openid>/members.json  # 入群申请人昵称缓存
```

> `config.json` 保存完整违禁词明文，请通过 WebUI 登录后查看；群内 `/违禁词列表` 优先显示带声调拼音，非中文词条隐藏。违禁词拼音依赖 `pinyin-pro`（已加入适配器依赖，安装依赖后生效），未安装时回退为隐藏词条。

#### 与伪代码的差异 / 升级

- 事件消息优先使用官方 `event_id` 被动回复，失败再回退到适配器 / 主动发送，减少主动消息权限依赖
- 配置、昵称、机器人状态都有缓存，避免每条消息都请求接口；配置/昵称文件用 `fs.watch` 自动监听重载，`/群管重载` 作为手动兜底并强制刷新机器人状态；不支持递归监听的环境回退到 30s/60s 缓存
- 禁言时长支持乱序、中文数字和混合写法；命令支持 `@成员 禁言` / `禁言@成员` / `@成员 解禁` / `解禁@成员`，并兼容「解决」
- 处理入群申请只需 openid，自动查找该用户最新待审批申请 ID；旧写法仍兼容
- 违禁词支持普通关键词和正则（`/正则/flags` 或 `re:正则`），正则做基础安全校验：拒绝嵌套量词、环视、反引用，长度最多 200
- 入群申请按钮使用 type=2 指令按钮，不需要 `INTERACTION` intent
- 机器人退群保留本群配置（伪代码会删除配置），重新进群后仍可使用
- 违禁词列表在群内显示带声调拼音（`pinyin-pro`），非中文词条隐藏；完整内容可在 WebUI 数据页查看；`/ID删除违禁词` 不显示原词
- 关闭入群申请通知时，自动同意 / 关键词逻辑仍然生效（伪代码会直接返回）
- 增加 `/群管状态`、`/群管重载`、`/查看进群欢迎`、`/查看退群欢送` 等辅助命令
- 禁言 / 违禁词对群主、管理员、机器人做保护；违禁词触发会合并多个命中词，只撤回一次、禁言取最大时长

## 与旧版的差异

- SDK：`qq-group-bot` 1.1.0（停更）→ `qq-official-bot` 1.3.6（持续维护）
- 域名：`api.sgroup.qq.com` → `api.bot.qq.com`（`sandbox` 已废弃）
- 配置：推荐只填 `AppID:AppSecret`，自动获取机器人 QQ；兼容 `机器人QQ号:AppID:AppSecret:...` 和旧版含 Token 配置（Token 被忽略）
- Intents：`GROUP_AT_MESSAGE_CREATE` + `C2C_MESSAGE_CREATE` 合并为 `GROUP_AND_C2C_EVENT`；新增 `GROUP_MEMBER`（1<<24）用于成员增减、入群申请
- Webhook：仍是 `/QQBot` 单路由，签名改用 Ed25519
- 频道/频道私信图片：legacy（普通消息）模式走 multipart `file_image` 上传，不需要公网 URL；MD 模式优先走官方素材上传（`qqbot-media://`），失败才回退公网 URL
- 被动回复：不再固定回复触发消息，而是用 60 分钟消息池里最旧的群消息 ID，并在使用后轮转；只有明确的被动消息 ID 错误才换下一条，下一条仍失败才走主动消息
- 引用索引：`REFIDX → 真实消息 ID` 持久化到 `data/QQBot/<机器人QQ号>/refmap.ndjson`，重启后仍可解析
- 消息元素：插件内部仍是扁平结构，收发边界自动转换，对上层透明

## 已知限制

- 「群成员详情」接口需要开放平台权限，未申请时返回 `11253`；身份/昵称会回退到消息事件字段
- 撤回别人的消息需要机器人有相应权限（如群管理员），是否成功以平台返回为准
- 改动前没有记录过的旧消息，平台只给 `REFIDX` 索引，无法还原真实消息 ID；新消息会持久化（收 24h / 发 7 天）
- 被动回复消息池保留 60 分钟；单条消息不限制尝试次数。仅明确的被动消息 ID 错误换下一条，连续失败后走主动消息（受主动消息配额限制）
- 素材上传需要开放平台相应接口权限，失败时会自动回退公网 URL
- 群内全量消息需要在群聊中点击机器人头像，进入设置，修改「获取群消息范围」
- 插件市场只支持单文件 `.js` 插件；目录插件只展示、不能通过 PR 提交；安装后依赖 TRSS 热加载或重启
- 市场镜像源可能因网络环境被限速/阻断；WebUI 会显示状态并自动回退到其他源或缓存
- GitHub PR 自动合并需要在仓库开启 Allow auto-merge，并允许 Actions 写入；Gitee 为镜像仓库
- 市场插件代码会在 TRSS 中执行，只应安装/发布可信代码

## 测试

```bash
npm test
```

离线集成测试：用桩替代 TRSS 框架与网络，但使用真实的 `qq-official-bot` 解析和真实插件代码，覆盖连接、消息解析、全量消息、群引用收发、元素转换、频道 multipart、被动回复消息池、Markdown 素材上传、引用索引持久化、群管理 API、通知、自动安装、master 说明、重连、冲突保护等（173 条断言）。

插件市场独立测试（本地插件扫描、市场搜索/安装、覆盖冲突、PR 助手校验、教程读取）：

```bash
npm run test:market
```

PR 市场校验：

```bash
node scripts/build-market-catalog.mjs
node scripts/validate-market-pr.mjs
```

## 致谢

- 旧版插件作者：[时雨🌌星空](https://github.com/TimeRainStarSky/Yunzai-QQBot-Plugin)
- SDK：[qq-official-bot](https://github.com/zhinjs/qq-official-bot)（凉菜）
- QQ 群：[1046894467](https://qm.qq.com/q/WdZoPbyPsI)